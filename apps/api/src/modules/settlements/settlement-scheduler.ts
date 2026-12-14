import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  BeforeApplicationShutdown,
} from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../common/prisma/prisma.service';
import { SettlementCalculation } from './settlement-calculation';
import { AdminSettlements } from './admin-settlements.service';
import { SettlementReconciliation } from './settlement-reconciliation';
import { cycle } from './settlement-policy';
import { issue } from './financial-ledger';
import { PayoutProviderPort } from './payout-provider';
@Injectable()
export class SettlementScheduler implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private queue?: Queue;
  private worker?: Worker;
  constructor(
    private db: PrismaService,
    private cfg: ConfigService,
    private calc: SettlementCalculation,
    private admin: AdminSettlements,
    private reconciliation: SettlementReconciliation,
    private provider: PayoutProviderPort,
  ) {}
  async run(now = new Date(), doctorId?: string): Promise<void> {
    const time = this.cfg.get<string>('SETTLEMENT_CUTOFF');
    if (!time) return;
    const window = cycle(now, this.cfg.getOrThrow<string>('SETTLEMENT_TIMEZONE'), time);
    const doctors = await this.db.financeEntry.findMany({
      where: {
        doctorId,
        kind: 'earning',
        item: null,
        policy: { not: null },
        at: { lt: window.cutoff },
      },
      select: { doctorId: true },
      distinct: ['doctorId'],
    });
    for (const d of doctors) await this.calc.prepare(d.doctorId, window);
    if (!this.provider.enabled) return;
    const batches = await this.db.settlement.findMany({
      where: {
        doctorId,
        batchKey: { not: null },
        status: { in: ['failed', 'processing', 'retrying'] },
      },
    });
    for (const s of batches) {
      try {
        if (s.status !== 'failed') await this.admin.recover(s.id);
        else if (s.scheduledPayoutDate < window.day || now >= window.retry)
          await this.admin.retryFailed(s.id);
      } catch {
        await issue(this.db, s.id, 'recovery_review');
      }
    }
  }
  async onApplicationBootstrap(): Promise<void> {
    const test = this.cfg.get('NODE_ENV') === 'test' || !!process.env.JEST_WORKER_ID;
    const url = this.cfg.get<string>(test ? 'TEST_REDIS_URL' : 'REDIS_URL');
    if (!url) return;
    if (
      test &&
      (!this.cfg.get('TEST_DATABASE_URL') ||
        new URL(url).pathname === new URL(this.cfg.getOrThrow<string>('REDIS_URL')).pathname ||
        new URL(this.cfg.getOrThrow<string>('TEST_DATABASE_URL')).pathname ===
          new URL(this.cfg.getOrThrow<string>('DATABASE_URL')).pathname)
    )
      throw Error('Isolated financial services required');
    const name = 'settlement-recovery';
    this.queue = new Queue(name, { connection: { url, maxRetriesPerRequest: 1 } });
    this.worker = new Worker(
      name,
      async (job) => {
        if (job.name === 'inspect') await this.reconciliation.scan();
        else await this.run();
      },
      { connection: { url } },
    );
    const warn = (): void => Logger.warn('Financial queue unavailable', 'SettlementScheduler');
    this.worker.on('error', warn);
    this.queue.on('error', warn);
    const opts = {
      removeOnComplete: true,
      removeOnFail: 20,
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
    };
    await this.queue.upsertJobScheduler(
      'daily-financial-review',
      { every: 86400000 },
      { name: 'inspect', opts },
    );
    await this.queue.upsertJobScheduler(
      'weekly-cutoff-check',
      { every: 60000 },
      { name: 'prepare', opts },
    );
    await this.queue.add('prepare', {}, { ...opts, jobId: 'startup-prepare' });
  }
  async beforeApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
  }
}
