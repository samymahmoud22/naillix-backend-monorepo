import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  BeforeApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { Queue, Worker } from 'bullmq';
import { isUUID } from 'class-validator';
import type { EnvConfig } from '../../common/config/env.validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import { StorageService } from '../../common/storage/storage.service';
import { InferenceClient, InferenceError, reportSchema } from './inference.client';

@Injectable()
export class ScanWorker implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(ScanWorker.name);
  private queue?: Queue;
  private worker?: Worker;
  private timer?: NodeJS.Timeout;
  private dispatch?: Promise<void>;
  constructor(
    private readonly db: PrismaService,
    private readonly config: ConfigService<EnvConfig, true>,
    private readonly storage: StorageService,
    private readonly client: InferenceClient,
  ) {}

  onApplicationBootstrap(): void {
    const test = this.config.get('NODE_ENV') === 'test' || Boolean(process.env.JEST_WORKER_ID);
    const url = this.config.get(test ? 'TEST_REDIS_URL' : 'REDIS_URL', { infer: true });
    if (!test && !url) {
      this.logger.warn('Scan dispatch requires REDIS_URL');
      return;
    }
    if (
      !url ||
      (test &&
        (!this.config.get('TEST_DATABASE_URL') ||
          new URL(this.config.get('TEST_DATABASE_URL')).pathname ===
            new URL(this.config.get('DATABASE_URL') ?? 'postgres://localhost/').pathname ||
          !this.config.get('TEST_S3_BUCKET') ||
          this.config.get('TEST_S3_BUCKET') === this.config.get('S3_BUCKET') ||
          new URL(url).pathname ===
            new URL(this.config.get('REDIS_URL') ?? 'redis://localhost/0').pathname))
    )
      throw new Error('Scan queue requires configured and isolated infrastructure');
    const name = 'nail-inference';
    this.queue = new Queue(name, {
      connection: { url, maxRetriesPerRequest: 1 },
      defaultJobOptions: {
        attempts: this.config.get('SCAN_JOB_ATTEMPTS', { infer: true }),
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: true,
        removeOnFail: true,
      },
    });
    this.worker = new Worker<{ scanId: string }>(name, (job) => this.process(job.data.scanId), {
      connection: { url },
    });
    this.worker.on('error', () => this.logger.warn('Scan worker connection interrupted'));
    this.queue.on('error', () => this.logger.warn('Scan queue connection interrupted'));
    this.timer = setInterval(() => this.wake(), 5000);
    this.timer.unref();
    this.wake();
  }
  wake(): void {
    if (this.queue && !this.dispatch)
      this.dispatch = this.reconcile(this.queue)
        .catch(() => this.logger.warn('Scan dispatch will retry'))
        .finally(() => {
          this.dispatch = undefined;
        });
  }
  private eligible(): Prisma.NailScanWhereInput {
    return {
      deletedAt: null,
      OR: [
        { processingState: 'queued' },
        { processingState: 'processing', leaseUntil: { lte: new Date() } },
      ],
    };
  }
  private async reconcile(queue: Queue): Promise<void> {
    let cursor: string | undefined;
    for (;;) {
      const rows: { id: string }[] = await this.db.nailScan.findMany({
        where: { ...this.eligible(), id: cursor ? { gt: cursor } : undefined },
        select: { id: true },
        orderBy: { id: 'asc' },
        take: 100,
      });
      if (!rows.length) return;
      await queue.addBulk(
        rows.map(({ id }) => ({ name: 'infer', data: { scanId: id }, opts: { jobId: id } })),
      );
      if (rows.length < 100) return;
      cursor = rows[rows.length - 1].id;
    }
  }
  async process(id: string): Promise<void> {
    if (!isUUID(id)) throw new Error('Invalid inference job identifier');
    const budget = this.config.get('SCAN_JOB_TIMEOUT_MS', { infer: true });
    const max = this.config.get('SCAN_JOB_ATTEMPTS', { infer: true });
    const signal = AbortSignal.timeout(budget);
    const scan = await this.db.$transaction(async (tx) => {
      const claim = await tx.nailScan.updateMany({
        where: { id, ...this.eligible(), attempt: { lt: max } },
        data: {
          processingState: 'processing',
          attempt: { increment: 1 },
          leaseUntil: new Date(Date.now() + budget + 5000),
        },
      });
      if (!claim.count) {
        await tx.nailScan.updateMany({
          where: { id, ...this.eligible(), attempt: { gte: max } },
          data: {
            processingState: 'failed',
            aiStatus: 'failed',
            failureCode: 'SERVICE_UNAVAILABLE',
            leaseUntil: null,
          },
        });
        return null;
      }
      return tx.nailScan.findUniqueOrThrow({
        where: { id },
        include: { images: { orderBy: { sortOrder: 'asc' } } },
      });
    });
    if (!scan) return;
    const fence = {
      id,
      deletedAt: null,
      attempt: scan.attempt,
      processingState: 'processing' as const,
    };
    try {
      const images = [];
      for (const image of scan.images) {
        signal.throwIfAborted();
        const bytes = await this.storage.readScanImage(image.imageUrl, scan.patientId, signal);
        images.push({ imageId: image.id, result: await this.client.predict(bytes, id, signal) });
      }
      const report = reportSchema.parse({ images });
      if (new Set(images.map((image) => image.result.model_version)).size !== 1)
        throw new InferenceError('INVALID_RESPONSE', false);
      signal.throwIfAborted();
      await this.db.$transaction(async (tx) => {
        const updated = await tx.nailScan.updateMany({
          where: fence,
          data: {
            aiRawResponse: report,
            processedAt: new Date(),
            processingState: 'completed',
            leaseUntil: null,
          },
        });
        if (updated.count === 1) {
          await tx.auditLog.create({
            data: {
              action: 'scan.completed',
              targetType: 'nail_scan',
              targetId: id,
            },
          });
        }
      });
    } catch (error) {
      const retry = scan.attempt < max && (!(error instanceof InferenceError) || error.retryable);
      await this.db.$transaction(async (tx) => {
        const updated = await tx.nailScan.updateMany({
          where: fence,
          data: {
            processingState: retry ? 'queued' : 'failed',
            failureCode: retry
              ? null
              : error instanceof InferenceError
                ? error.code
                : 'SERVICE_UNAVAILABLE',
            aiStatus: retry ? null : 'failed',
            leaseUntil: null,
          },
        });
        if (!retry && updated.count === 1) {
          await tx.auditLog.create({
            data: {
              action: 'scan.failed',
              targetType: 'nail_scan',
              targetId: id,
            },
          });
        }
      });
      if (retry) throw new Error('Transient inference failure');
    }
  }
  async beforeApplicationShutdown(): Promise<void> {
    clearInterval(this.timer);
    await this.dispatch;
    await this.worker?.close();
    await this.queue?.close();
  }
}
