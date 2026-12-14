import { randomUUID } from 'node:crypto';
import type { TestingModule } from '@nestjs/testing';
import { paymentModule, FixtureProvider, signature } from './payment-fixture';
import { subscriptionFixture } from './subscription-fixture';
import { SubscriptionCheckoutService } from '../src/modules/subscriptions/subscription-checkout.service';
import { SubscriptionClock, periodEnd } from '../src/modules/subscriptions/subscription-policy';
import { LifecycleService } from '../src/modules/subscriptions/lifecycle.service';
import { EntitlementService } from '../src/modules/subscriptions/entitlement.service';
import { SubscriptionRecovery } from '../src/modules/subscriptions/subscription-recovery';
import { PaymentReconciliationService } from '../src/modules/payments/payment-reconciliation.service';
import { RefundService } from '../src/modules/payments/refund.service';
describe('Subscription ledger', () => {
  let app: TestingModule,
    provider: FixtureProvider,
    f: Awaited<ReturnType<typeof subscriptionFixture>>,
    now: Date;
  beforeAll(async () => {
    ({ module: app, provider } = await paymentModule());
    jest.spyOn(app.get(SubscriptionClock), 'now').mockImplementation(() => now);
  });
  beforeEach(async () => {
    now = new Date();
    f = await subscriptionFixture(app);
  });
  afterEach(async () => {
    await f.cleanup();
  });
  afterAll(async () => {
    await app.close();
  });
  async function purchase(
    requestKey: string = randomUUID(),
    subscriptionId?: string,
  ): Promise<string> {
    const target = subscriptionId ? { subscriptionId } : { planCode: f.plan.code };
    return (
      await app
        .get(SubscriptionCheckoutService)
        .checkout(f.patient.actor, { ...target, requestKey, method: 'bank_card' })
    ).reference;
  }
  async function hook(ref: string): Promise<void> {
    const t = provider.events.get(ref)!;
    await app
      .get(PaymentReconciliationService)
      .webhook({ type: 'TRANSACTION', obj: t }, signature(t));
  }
  const current = (): ReturnType<LifecycleService['current']> =>
    app.get(LifecycleService).current(f.patient.actor);
  it('serializes competing purchases, callbacks and cancellation with a single receipt', async () => {
    const k = randomUUID();
    const [a, b] = await Promise.all([purchase(k), purchase(k)]);
    expect(a).toBe(b);
    await expect(purchase()).rejects.toThrow('pending');
    await Promise.all([hook(a), hook(a)]);
    const s = (await current()).current!;
    expect(s.priceEgp).toBe('11.23');
    expect(s.receiptId).toBeTruthy();
    const cancel = (): Promise<unknown> =>
      app.get(LifecycleService).cancel(f.patient.actor.id, { subscriptionId: s.id });
    await Promise.all([cancel(), cancel()]);
    expect((await current()).features).toContain('report.full');
    expect(
      await f.db.auditLog.count({ where: { targetId: s.id, action: 'subscription.canceled' } }),
    ).toBe(1);
    now = s.currentPeriodEnd;
    expect((await current()).features).not.toContain('report.full');
    const jobs = app.get(SubscriptionRecovery);
    await Promise.all([jobs.expire(f.patient.actor.id), jobs.expire(f.patient.actor.id)]);
    expect(
      await f.db.auditLog.count({ where: { targetId: s.id, action: 'subscription.expired' } }),
    ).toBe(1);
    expect(await app.get(EntitlementService).report(f.patient.actor.id, true)).toBe(true);
  });
  it('recovers a missed callback with the purchase-time amount after a price edit', async () => {
    const ref = await purchase();
    await f.db.plan.update({
      where: { id: f.plan.id },
      data: { priceEgp: 33, isPriceConfirmed: false },
    });
    now = new Date(+now + 120000);
    const jobs = app.get(SubscriptionRecovery);
    await jobs.reconcile();
    await jobs.reconcile();
    expect((await current()).current).toMatchObject({ reference: ref, priceEgp: '11.23' });
  });
  it('processes expiry concurrently with renewal and duplicate delivery', async () => {
    await hook(await purchase());
    const first = (await current()).current!;
    now = new Date(+first.currentPeriodEnd - 60000);
    const ref = await purchase(randomUUID(), first.id);
    now = first.currentPeriodEnd;
    await Promise.all([
      hook(ref),
      hook(ref),
      app.get(SubscriptionRecovery).expire(f.patient.actor.id),
    ]);
    const next = (await current()).current!;
    expect(next.reference).toBe(ref);
    expect(next.currentPeriodEnd).toEqual(periodEnd(now, 'monthly'));
    expect(await f.db.subscription.count({ where: { userId: f.patient.actor.id } })).toBe(2);
  });
  it('early renewal starts at the paid-through date and failed renewal emits one event', async () => {
    await hook(await purchase());
    const first = (await current()).current!;
    const ref = await purchase(randomUUID(), first.id);
    provider.events.get(ref)!.success = false;
    await hook(ref);
    await hook(ref);
    const declined = await f.db.payment.findUniqueOrThrow({ where: { referenceCode: ref } });
    expect(
      await f.db.auditLog.count({
        where: { targetId: declined.entityId, action: 'subscription.renewal_failed' },
      }),
    ).toBe(1);
    expect((await current()).upcoming).toBeNull();
    await hook(await purchase(randomUUID(), first.id));
    expect((await current()).upcoming?.currentPeriodStart).toEqual(first.currentPeriodEnd);
  });
  it.each(['amount', 'currency', 'failure'])('rejects %s without activation', async (fault) => {
    const ref = await purchase();
    const t = provider.events.get(ref)!;
    if (fault === 'amount') t.amount_cents++;
    else if (fault === 'currency') t.currency = 'USD';
    else t.success = false;
    await hook(ref);
    expect((await current()).current).toBeNull();
  });
  it('routes a conflicting capture after decline to review without activating', async () => {
    const ref = await purchase();
    const event = provider.events.get(ref)!;
    event.success = false;
    await hook(ref);
    event.success = true;
    await hook(ref);
    expect((await current()).current).toBeNull();
    expect(await f.db.payment.findUnique({ where: { referenceCode: ref } })).toMatchObject({
      reviewReason: 'subscription_activation_review',
      verifiedAt: null,
    });
  });
  it('flags a period missing its capture once and blocks access immediately', async () => {
    const ref = await purchase();
    await hook(ref);
    const p = await f.db.payment.update({
      where: { referenceCode: ref },
      data: { status: 'failed', verifiedAt: null },
    });
    expect((await current()).features).not.toContain('report.full');
    const jobs = app.get(SubscriptionRecovery);
    await jobs.reconcile();
    await jobs.reconcile();
    expect(
      await f.db.auditLog.count({
        where: { targetId: p.id, action: 'payment.reconciliation_required' },
      }),
    ).toBe(1);
  });
  it('rolls back the entire capture on receipt failure and accepts retry', async () => {
    const ref = await purchase();
    const p = await f.db.payment.findUniqueOrThrow({ where: { referenceCode: ref } });
    const blocker = await f.db.invoice.create({
      data: { paymentId: p.id, userId: p.userId, invoiceNumber: randomUUID() },
    });
    await expect(hook(ref)).rejects.toThrow();
    expect((await current()).current).toBeNull();
    await f.db.invoice.delete({ where: { id: blocker.id } });
    await hook(ref);
    expect((await current()).current).toBeTruthy();
  });
  it('records partial and full refunds without silently shortening access', async () => {
    const ref = await purchase();
    await hook(ref);
    const s = (await current()).current!;
    for (const amountMinor of [23, 1100]) {
      await app
        .get(RefundService)
        .request(f.admin.id, ref, { requestKey: randomUUID(), amountMinor });
      await hook(ref);
    }
    expect((await current()).current?.refundedEgp).toBe('11.23');
    expect((await current()).features).toContain('report.pdf');
    expect(
      await f.db.auditLog.count({
        where: { targetId: s.id, action: 'subscription.refund_review' },
      }),
    ).toBe(2);
  });
  it('routes capture after cancellation during renewal to financial review', async () => {
    await hook(await purchase());
    const first = (await current()).current!;
    const ref = await purchase(randomUUID(), first.id);
    await app.get(LifecycleService).cancel(f.patient.actor.id, { subscriptionId: first.id });
    await hook(ref);
    expect((await current()).upcoming).toBeNull();
    expect(await f.db.payment.findUnique({ where: { referenceCode: ref } })).toMatchObject({
      status: 'successful',
      verifiedAt: null,
      reviewReason: 'subscription_activation_review',
    });
  });
  it('concurrent refund and replay preserve the single activated period', async () => {
    const ref = await purchase();
    await hook(ref);
    await Promise.all([
      hook(ref),
      app
        .get(RefundService)
        .request(f.admin.id, ref, { requestKey: randomUUID(), amountMinor: 1123 }),
    ]);
    expect(await f.db.subscription.count({ where: { userId: f.patient.actor.id } })).toBe(1);
    expect((await current()).current?.refundedEgp).toBe('11.23');
  });
  it('retains the receipt but flags missing evidence after a late capture', async () => {
    const ref = await purchase();
    now = new Date(+now + 3601000);
    await hook(ref);
    await app.get(SubscriptionRecovery).reconcile();
    expect((await current()).current).toBeNull();
    const payment = await f.db.payment.findUniqueOrThrow({
      where: { referenceCode: ref },
      include: { invoice: true },
    });
    expect(payment.invoice).toBeTruthy();
    expect(payment.reviewReason).toBe('subscription_activation_review');
  });
  it('Pro checkout leaves clinical access gated by verification', async () => {
    const userId = f.doctor.actor.id;
    await f.db.subscription.updateMany({ where: { userId }, data: { status: 'expired' } });
    await f.db.doctorProfile.update({ where: { userId }, data: { verificationStatus: 'pending' } });
    await f.db.user.update({ where: { id: userId }, data: { phone: '01000000000' } });
    const pro = await f.db.plan.create({
      data: {
        nameEn: 'Synthetic',
        nameAr: 'Synthetic',
        targetRole: 'doctor',
        priceEgp: 25,
        code: 'naillix_pro_monthly_' + randomUUID().slice(0, 8),
        billingInterval: 'monthly',
        isPriceConfirmed: true,
      },
    });
    try {
      const checkout = app.get(SubscriptionCheckoutService);
      const { reference } = await checkout.checkout(f.doctor.actor, {
        planCode: pro.code,
        method: 'bank_card',
        requestKey: randomUUID(),
      });
      await hook(reference);
      const rights = app.get(EntitlementService);
      expect(await rights.has(userId, 'pro')).toBe(false);
      await f.db.doctorProfile.update({
        where: { userId },
        data: { verificationStatus: 'verified' },
      });
      expect(await rights.has(userId, 'pro')).toBe(true);
      now = (await app.get(LifecycleService).current(f.doctor.actor)).current!.currentPeriodEnd;
      expect(await rights.has(userId, 'pro')).toBe(false);
    } finally {
      const ps = await f.db.payment.findMany({ where: { userId, subscriptionPlanId: pro.id } });
      await f.db.auditLog.deleteMany({
        where: { targetId: { in: ps.flatMap((p) => [p.id, p.entityId]) } },
      });
      await f.db.invoice.deleteMany({ where: { paymentId: { in: ps.map((p) => p.id) } } });
      await f.db.subscription.deleteMany({ where: { userId, planId: pro.id } });
      await f.db.payment.deleteMany({ where: { userId, subscriptionPlanId: pro.id } });
      await f.db.plan.delete({ where: { id: pro.id } });
    }
  });
  it('recovers a period missed during worker downtime from the persistent queue on restart', async () => {
    const jobs = app.get(SubscriptionRecovery);
    await jobs.onApplicationBootstrap();
    await jobs.beforeApplicationShutdown();
    const sub = await f.db.subscription.create({
      data: {
        userId: f.patient.actor.id,
        planId: f.plan.id,
        planCode: f.plan.code,
        status: 'active',
        currentPeriodStart: new Date(+now - 120000),
        currentPeriodEnd: new Date(+now - 60000),
      },
    });
    try {
      await jobs.onApplicationBootstrap();
      for (let attempt = 0; attempt < 40; attempt++) {
        const saved = await f.db.subscription.findUniqueOrThrow({ where: { id: sub.id } });
        if (saved.status === 'expired') break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(
        await f.db.auditLog.count({ where: { targetId: sub.id, action: 'subscription.expired' } }),
      ).toBe(1);
    } finally {
      await jobs.beforeApplicationShutdown();
      await f.db.auditLog.deleteMany({ where: { targetId: sub.id } });
    }
  });
  it('checks account status and verification independently of Pro', async () => {
    const rights = app.get(EntitlementService),
      id = f.doctor.actor.id;
    expect(await rights.has(id, 'pro')).toBe(true);
    await f.db.doctorProfile.update({
      where: { userId: id },
      data: { verificationStatus: 'pending' },
    });
    expect(await rights.has(id, 'pro')).toBe(false);
    await f.db.doctorProfile.update({
      where: { userId: id },
      data: { verificationStatus: 'verified' },
    });
    await f.db.user.update({ where: { id }, data: { status: 'suspended' } });
    expect(await rights.has(id, 'pro')).toBe(false);
  });
});
