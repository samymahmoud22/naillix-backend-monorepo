import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  BeforeApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker } from 'bullmq';
import { isUUID } from 'class-validator';
import type { EnvConfig } from '../../common/config/env.validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import { expireHold } from './booking-events';

@Injectable()
export class BookingExpiry implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private queue?: Queue;
  private worker?: Worker;
  private readonly logger = new Logger(BookingExpiry.name);
  constructor(
    private readonly db: PrismaService,
    private readonly config: ConfigService<EnvConfig, true>,
  ) {}
  async onApplicationBootstrap(): Promise<void> {
    const test = this.config.get('NODE_ENV') === 'test' || Boolean(process.env.JEST_WORKER_ID);
    const url = this.config.get(test ? 'TEST_REDIS_URL' : 'REDIS_URL', { infer: true });
    if (!url) {
      if (test) throw new Error('An isolated booking queue is required');
      return;
    }
    if (
      test &&
      (!this.config.get('TEST_DATABASE_URL') ||
        new URL(this.config.get('TEST_DATABASE_URL')).pathname ===
          new URL(this.config.get('DATABASE_URL')).pathname ||
        Number(new URL(url).pathname.slice(1)) ===
          Number(new URL(this.config.get('REDIS_URL')).pathname.slice(1)))
    )
      throw new Error('Booking tests require separate database and Redis indexes');
    const name = 'payments-hold-expiry';
    this.queue = new Queue(name, {
      connection: { url, maxRetriesPerRequest: 1 },
      defaultJobOptions: {
        removeOnComplete: true,
        removeOnFail: 100,
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
      },
    });
    this.queue.on('error', () => this.logger.warn('Booking queue connection interrupted'));
    this.worker = new Worker<{ id?: string }>(
      name,
      async (job) => {
        if (job.name === 'recover') {
          await this.recover();
          return;
        }
        if (!isUUID(job.data.id)) throw new Error('Invalid hold identifier');
        await this.expire(job.data.id!);
      },
      { connection: { url } },
    );
    this.worker.on('error', () => this.logger.warn('Booking worker connection interrupted'));
    await this.queue.upsertJobScheduler(
      'recover-expired-holds',
      { every: this.config.get('BOOKING_RECOVERY_INTERVAL_MS', { infer: true }) },
      { name: 'recover', data: {}, opts: { removeOnComplete: true, removeOnFail: 100 } },
    );
  }
  schedule(id: string, expires: Date): void {
    void this.queue
      ?.add('expire', { id }, { jobId: id, delay: Math.max(0, +expires - Date.now()) })
      .catch(() => this.logger.warn('Hold will be recovered from PostgreSQL'));
  }
  async expire(id: string): Promise<void> {
    await this.db.$transaction((tx) => expireHold(tx, id, new Date()));
  }
  async recover(): Promise<void> {
    const due = await this.db.consultation.findMany({
      where: { status: 'pending_payment', holdExpiresAt: { lte: new Date() } },
      orderBy: [{ holdExpiresAt: 'asc' }, { id: 'asc' }],
      take: 100,
      select: { id: true },
    });
    for (const row of due) await this.expire(row.id);
  }
  async beforeApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
  }
}
