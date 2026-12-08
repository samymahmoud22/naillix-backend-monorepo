import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, PrismaClient } from '@prisma/client';
import type { EnvConfig } from '../config/env.validation';

export interface DatabaseHealthResult {
  status: 'up' | 'down' | 'not_configured';
  latencyMs?: number;
}

export interface TransactionOptions {
  isolationLevel?: Prisma.TransactionIsolationLevel;
  maxWaitMs?: number;
  timeoutMs?: number;
  maxRetriesOnSerializationFailure?: number;
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  private readonly isConfigured: boolean;

  constructor(configService: ConfigService<EnvConfig, true>) {
    const nodeEnv = configService.get('NODE_ENV', { infer: true });
    const isTestRuntime = nodeEnv === 'test' || Boolean(process.env.JEST_WORKER_ID);
    const testDatabaseUrl = configService.get('TEST_DATABASE_URL', { infer: true });
    const primaryDatabaseUrl = configService.get('DATABASE_URL', { infer: true });
    const databaseUrl = isTestRuntime && testDatabaseUrl ? testDatabaseUrl : primaryDatabaseUrl;
    super(
      databaseUrl
        ? {
            datasources: {
              db: { url: databaseUrl },
            },
          }
        : undefined,
    );
    this.isConfigured = Boolean(databaseUrl);
  }

  async onModuleInit(): Promise<void> {
    if (!this.isConfigured) {
      this.logger.warn('DATABASE_URL is not set; skipping automatic Prisma connection on init');
      return;
    }
    await this.$connect();
    this.logger.log('Connected to PostgreSQL via Prisma');
  }

  async onModuleDestroy(): Promise<void> {
    if (this.isConfigured) {
      await this.$disconnect();
    }
  }

  /**
   * Executes a lightweight `SELECT 1` query to verify live PostgreSQL connectivity.
   */
  async checkHealth(): Promise<DatabaseHealthResult> {
    if (!this.isConfigured) {
      return { status: 'not_configured' };
    }

    const start = performance.now();
    try {
      await this.$queryRaw`SELECT 1`;
      return {
        status: 'up',
        latencyMs: Number((performance.now() - start).toFixed(2)),
      };
    } catch (error: unknown) {
      this.logger.error(
        'PostgreSQL health check failed',
        error instanceof Error ? error.message : String(error),
      );
      return { status: 'down' };
    }
  }

  /**
   * Executes a multi-step database unit of work inside an ACID PostgreSQL transaction,
   * with optional automatic retry on transient serialization/deadlock conflicts (`P2034`).
   */
  async executeInTransaction<T>(
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
    options: TransactionOptions = {},
  ): Promise<T> {
    const {
      isolationLevel = Prisma.TransactionIsolationLevel.ReadCommitted,
      maxWaitMs = 5000,
      timeoutMs = 10000,
      maxRetriesOnSerializationFailure = 2,
    } = options;

    let attempt = 0;
    while (true) {
      try {
        return await this.$transaction(fn, {
          isolationLevel,
          maxWait: maxWaitMs,
          timeout: timeoutMs,
        });
      } catch (error: unknown) {
        attempt += 1;
        if (
          PrismaService.isSerializationConflict(error) &&
          attempt <= maxRetriesOnSerializationFailure
        ) {
          this.logger.warn(
            `Retrying transaction after serialization conflict (attempt ${attempt}/${maxRetriesOnSerializationFailure})`,
          );
          continue;
        }
        throw error;
      }
    }
  }

  /**
   * Soft-deletes a nail scan by stamping `deletedAt` in UTC while preserving
   * linked clinical/consultation referential integrity.
   */
  async softDeleteNailScan(scanId: string): Promise<void> {
    await this.nailScan.update({
      where: { id: scanId },
      data: { deletedAt: new Date() },
    });
  }

  static isUniqueConstraintViolation(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
  }

  static isForeignKeyViolation(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003';
  }

  static isSerializationConflict(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034';
  }
}
