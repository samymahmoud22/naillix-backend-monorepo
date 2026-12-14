import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  BeforeApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker } from 'bullmq';
import { PrismaService } from '../../common/prisma/prisma.service';
import { PaymentReconciliationService } from '../payments/payment-reconciliation.service';
import { subscriptionEvent, reviewPeriod } from './subscription-events';
import { SubscriptionClock, periodEnd } from './subscription-policy';
@Injectable()
export class SubscriptionRecovery implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private worker?: Worker;
  private queue?: Queue;
  private logger = new Logger(SubscriptionRecovery.name);
  constructor(
    private db: PrismaService,
    private config: ConfigService,
    private clock: SubscriptionClock,
    private payments: PaymentReconciliationService,
  ) {}
  async onApplicationBootstrap(): Promise<void> {
    const test = this.config.get('NODE_ENV') === 'test' || !!process.env.JEST_WORKER_ID;
    const url = this.config.get<string>(test ? 'TEST_REDIS_URL' : 'REDIS_URL');
    if (!url) return;
    if (
      test &&
      (!this.config.get('TEST_DATABASE_URL') ||
        new URL(this.config.getOrThrow<string>('TEST_DATABASE_URL')).pathname ===
          new URL(this.config.getOrThrow<string>('DATABASE_URL')).pathname ||
        new URL(url).pathname === new URL(this.config.getOrThrow<string>('REDIS_URL')).pathname)
    )
      throw Error('Isolated subscription queue required');
    const name = 'subscription-recovery';
    this.queue = new Queue(name, { connection: { url, maxRetriesPerRequest: 1 } });
    this.worker = new Worker(
      name,
      async (job) => {
        if (job.name === 'expire') await this.expire();
        else await this.reconcile();
      },
      { connection: { url } },
    );
    const warn = (): void => this.logger.warn('Subscription queue interrupted');
    this.queue.on('error', warn);
    this.worker.on('error', warn);
    const opts = {
      removeOnComplete: true,
      removeOnFail: 20,
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
    };
    await this.queue.upsertJobScheduler(
      'daily-expiry',
      { every: 86400000 },
      { name: 'expire', opts },
    );
    await this.queue.upsertJobScheduler(
      'recover-billing',
      { every: 300000 },
      { name: 'recover', opts },
    );
    await this.queue.add('expire', {}, { ...opts, jobId: 'startup-expiry' });
    await this.queue.add('recover', {}, { ...opts, jobId: 'startup-reconcile' });
  }
  async expire(userId?: string): Promise<void> {
    const now = this.clock.now();
    for (;;) {
      const due = await this.db.subscription.findMany({
        where: { userId, status: { in: ['active', 'canceled'] }, currentPeriodEnd: { lte: now } },
        select: { id: true },
        take: 100,
      });
      for (const { id } of due)
        await this.db.$transaction(async (tx) => {
          const result = await tx.subscription.updateMany({
            where: { id, currentPeriodEnd: { lte: now }, status: { in: ['active', 'canceled'] } },
            data: { status: 'expired' },
          });
          if (result.count) await subscriptionEvent(tx, id, 'expired');
        });
      if (due.length < 100) return;
    }
  }
  async reconcile(): Promise<void> {
    const now = this.clock.now();
    let cursor: string | undefined;
    do {
      const page = await this.db.payment.findMany({
        where: {
          subscriptionPlanId: { not: null },
          id: { gt: cursor },
          OR: [
            { status: { in: ['pending', 'processing', 'successful', 'refunded'] } },
            { period: { isNot: null } },
          ],
        },
        include: { period: true },
        orderBy: { id: 'asc' },
        take: 100,
      });
      for (const p of page) {
        const s = p.period;
        if (p.status === 'successful' || p.status === 'refunded') {
          if (
            !s ||
            !p.verifiedAt ||
            !p.providerTxnId ||
            s.id !== p.entityId ||
            s.userId !== p.userId ||
            s.planId !== p.subscriptionPlanId ||
            s.planCode !== p.subscriptionCode ||
            !p.billingInterval ||
            +periodEnd(s.currentPeriodStart, p.billingInterval) !== +s.currentPeriodEnd
          )
            await reviewPeriod(this.db, p.id, 'period_evidence_mismatch');
          continue;
        }
        if (s) await reviewPeriod(this.db, p.id, 'period_without_capture');
        if (p.status !== 'pending' && p.status !== 'processing') continue;
        if (+now - +p.createdAt < 60000) continue;
        try {
          await this.payments.recoverSubscription(p.id);
        } catch {
          await reviewPeriod(this.db, p.id, 'inquiry_unavailable');
        }
        if (p.checkoutExpiresAt && p.checkoutExpiresAt <= now)
          await this.db.$transaction(async (tx) => {
            const closed = await tx.payment.updateMany({
              where: { id: p.id, status: { in: ['pending', 'processing'] } },
              data: { status: 'cancelled', reviewReason: 'checkout_expired' },
            });
            if (closed.count) await reviewPeriod(tx, p.id, 'checkout_expired');
          });
      }
      cursor = page.length === 100 ? page.at(-1)?.id : undefined;
    } while (cursor);
  }
  async beforeApplicationShutdown(): Promise<void> {
    await this.worker?.close();
    await this.queue?.close();
  }
}
