import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvConfig } from '../../common/config/env.validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import { StorageService } from '../../common/storage/storage.service';
import type { LivenessResponseDto, ReadinessResponseDto } from './dto/health.dto';

@Injectable()
export class HealthService {
  constructor(
    private readonly configService: ConfigService<EnvConfig, true>,
    private readonly prismaService: PrismaService,
    private readonly redisService: RedisService,
    private readonly storageService: StorageService,
  ) {}

  private async aiReadiness(): Promise<string> {
    const url = this.configService.get('AI_SERVICE_URL', { infer: true });
    if (!url) return 'not_configured';
    try {
      const response = await fetch(new URL('/ready', url), {
        signal: AbortSignal.timeout(1000),
        redirect: 'error',
      });
      const info = (await response.json()) as { status?: string };
      if (response.ok && (info.status === 'ready' || info.status === 'simulation'))
        return info.status;
      return info.status === 'BLOCKED_MODEL_REQUIRED' ? info.status : 'down';
    } catch {
      return 'down';
    }
  }

  getLiveness(): LivenessResponseDto {
    return {
      status: 'ok',
      service: 'naillix-api',
      version: '0.1.0',
      environment: this.configService.get('NODE_ENV', { infer: true }),
      uptimeSeconds: Number(process.uptime().toFixed(3)),
      timestamp: new Date().toISOString(),
    };
  }

  async getReadiness(verbose = false): Promise<ReadinessResponseDto> {
    const [dbHealth, redisHealth, storageHealth] = await Promise.all([
      this.prismaService.checkHealth(),
      this.redisService.checkHealth(),
      this.storageService.checkHealth(),
    ]);

    if (dbHealth.status === 'down') {
      throw new ServiceUnavailableException('PostgreSQL database is unreachable');
    }
    if (redisHealth.status === 'down') {
      throw new ServiceUnavailableException('Redis cache/rate-limit store is unreachable');
    }
    if (storageHealth.status === 'down') {
      throw new ServiceUnavailableException('Private S3/MinIO object storage is unreachable');
    }

    const base: ReadinessResponseDto = {
      status: 'ready',
      service: 'naillix-api',
      checks: {
        api: 'up',
        database: dbHealth.status,
        ...(verbose && dbHealth.latencyMs !== undefined
          ? { databaseLatencyMs: dbHealth.latencyMs }
          : {}),
        redis: redisHealth.status,
        ...(verbose && redisHealth.latencyMs !== undefined
          ? { redisLatencyMs: redisHealth.latencyMs }
          : {}),
        storage: storageHealth.status,
        ...(verbose && storageHealth.latencyMs !== undefined
          ? { storageLatencyMs: storageHealth.latencyMs }
          : {}),
        aiService: await this.aiReadiness(),
      },
      timestamp: new Date().toISOString(),
    };

    if (verbose) {
      base.timezone = this.configService.get('APP_TIMEZONE', { infer: true });
    }

    return base;
  }
}
