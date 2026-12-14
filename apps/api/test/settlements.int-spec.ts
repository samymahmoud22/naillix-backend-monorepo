import { randomUUID } from 'node:crypto';
import * as journal from '../src/modules/settlements/financial-ledger';
import { financeModule, financeFixture, type FinanceFixture } from './settlement-fixture';
import { SettlementCalculation } from '../src/modules/settlements/settlement-calculation';
import { SettlementScheduler } from '../src/modules/settlements/settlement-scheduler';
import { SettlementReconciliation } from '../src/modules/settlements/settlement-reconciliation';
import { cycle } from '../src/modules/settlements/settlement-policy';
import { AdminSettlements } from '../src/modules/settlements/admin-settlements.service';
import { DoctorEarnings, FinancialReporting } from '../src/modules/settlements/financial-reporting';
import { FinancialLedger, issue } from '../src/modules/settlements/financial-ledger';
import { RefundService } from '../src/modules/payments/refund.service';
import { PaymentReconciliationService } from '../src/modules/payments/payment-reconciliation.service';
describe('Doctor financial journal', () => {
  let env: Awaited<ReturnType<typeof financeModule>>,
    f: FinanceFixture,
    admin: AdminSettlements,
    check: SettlementReconciliation;
  const window = cycle(new Date(Date.now() + 8 * 86400000), 'Africa/Cairo', '09:00');
  const prepare = (): Promise<string | null> =>
    env.module.get(SettlementCalculation).prepare(f.doctorId, window);
  const refund = (ref: string, amountMinor: number): Promise<unknown> =>
    env.module
      .get(RefundService)
      .request(f.admin.id, ref, { amountMinor, requestKey: randomUUID() });
  const summary = (): ReturnType<DoctorEarnings['summary']> =>
    env.module.get(DoctorEarnings).summary(f.doctorId, {});
  beforeAll(async () => {
    env = await financeModule();
    admin = env.module.get(AdminSettlements);
    check = env.module.get(SettlementReconciliation);
  });
  beforeEach(async () => {
    f = await financeFixture(env.module, env.cfg);
    env.rail.calls = 0;
    env.rail.mode = 'paid';
  });
  afterEach(async () => {
    await f.cleanup();
  });
  afterAll(async () => {
    await env.module.close();
  });
  async function setup(): Promise<{ id: string; ref: string }> {
    const v = await f.visitPayment();
    await v.complete();
    const id = (await prepare())!;
    await admin.decide(f.adminActor, id, 'approved');
    return { id, ref: v.ref };
  }
  it.each(['pending', 'failed'] as const)(
    'does not grant earnings from %s payment evidence',
    async (status) => {
      const booking = await f.booking();
      const c = await f.db.consultation.findUniqueOrThrow({
        where: { id: booking.consultationId },
      });
      await f.db.payment.create({
        data: {
          entityId: c.id,
          userId: c.patientId,
          entityType: 'consultation',
          method: 'bank_card',
          status,
          referenceCode: randomUUID(),
          amountEgp: c.feeEgp,
        },
      });
      await f.db.$transaction((tx) => env.module.get(FinancialLedger).accrue(tx, c));
      expect((await summary()).gross).toBe('0.00');
      expect(await prepare()).toBeNull();
    },
  );
  it('rolls back the batch, items and journal together on an interrupted event', async () => {
    const v = await f.visitPayment();
    await v.complete();
    const emit = journal.event;
    const mock = jest
      .spyOn(journal, 'event')
      .mockImplementation((tx, id, action, actorId, meta) => {
        if (action === 'prepared') throw new Error('interrupted');
        return emit(tx, id, action, actorId, meta);
      });
    try {
      await expect(prepare()).rejects.toThrow('interrupted');
    } finally {
      mock.mockRestore();
    }
    expect(await f.db.settlement.count({ where: { doctorId: f.doctorId } })).toBe(0);
    expect(await f.db.settlementItem.count({ where: { paymentId: v.paymentId } })).toBe(0);
    expect((await summary()).available).toBe('111.10');
    expect(await prepare()).toBeTruthy();
  });
  it('rejects currency mixing in PostgreSQL', async () => {
    const v = await f.visitPayment();
    const e = await f.db.financeEntry.findFirstOrThrow({ where: { paymentId: v.paymentId } });
    await expect(
      f.db.financeEntry.create({
        data: {
          ...e,
          id: randomUUID(),
          key: randomUUID(),
          kind: 'refund',
          amount: -1,
          currency: 'USD',
        },
      }),
    ).rejects.toThrow();
  });
  it('recovers an uncertain transfer through the startup job after worker downtime', async () => {
    const jobs = env.module.get(SettlementScheduler);
    await jobs.onApplicationBootstrap();
    await jobs.beforeApplicationShutdown();
    const { id } = await setup();
    env.rail.mode = 'timeout';
    expect(await admin.payout(f.adminActor, id)).toBe('processing');
    try {
      await jobs.onApplicationBootstrap();
      for (let n = 0; n < 40; n++) {
        if ((await summary()).paid === '111.10') break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect((await summary()).paid).toBe('111.10');
      expect(env.rail.calls).toBe(1);
    } finally {
      await jobs.beforeApplicationShutdown();
    }
  });
  it('books, verifies signed capture, completes care and reconciles exact doctor balances once', async () => {
    const v = await f.visitPayment(true);
    expect(await summary()).toMatchObject({ captured: '123.45', gross: '0.00' });
    expect(await prepare()).toBeNull();
    await v.complete();
    env.cfg.APPROVED_COMMISSION = 'new:500:2000-01-01T00:00:00Z';
    const c = await f.db.consultation.findUniqueOrThrow({ where: { id: v.id } });
    await Promise.all(
      [1, 2].map(() => f.db.$transaction((tx) => env.module.get(FinancialLedger).accrue(tx, c))),
    );
    expect(await summary()).toMatchObject({
      gross: '123.45',
      commission: '12.35',
      video: '123.45',
      available: '111.10',
      paid: '0.00',
    });
    const [a, b] = await Promise.all([prepare(), prepare()]);
    expect(a).toBeTruthy();
    expect(a).toBe(b);
    const id = a!;
    const review = await env.module.get(FinancialReporting).detail(id);
    expect(review).toMatchObject({
      total: '111.10',
      count: 1,
      items: [{ reference: v.ref, rateBps: 1000 }],
    });
    expect(await summary()).toMatchObject({ allocated: '111.10', available: '0.00' });
    const approvals = await Promise.allSettled(
      [1, 2].map(() => admin.decide(f.adminActor, id, 'approved')),
    );
    expect(approvals.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const payments = await Promise.allSettled([1, 2].map(() => admin.payout(f.adminActor, id)));
    expect(payments.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(env.rail.calls).toBe(1);
    expect(await summary()).toMatchObject({ allocated: '0.00', paid: '111.10' });
    await check.checkPayment(v.paymentId);
    await check.checkBatch(id);
    expect(
      await f.db.settlementIssue.count({ where: { sourceId: { in: [v.paymentId, id] } } }),
    ).toBe(0);
    await expect(admin.payout(f.adminActor, id)).rejects.toThrow();
    await refund(v.ref, 1000);
    await env.module.get(PaymentReconciliationService).reconcile(v.ref, f.admin.id);
    expect(await summary()).toMatchObject({ refunded: '10.00', paid: '111.10' });
    expect(
      await f.db.settlementIssue.count({ where: { sourceId: id, reason: 'refund_paid' } }),
    ).toBe(1);
  });
  it('holds unapproved gross and never silently applies a later policy', async () => {
    env.cfg.APPROVED_COMMISSION = undefined;
    const v = await f.visitPayment();
    await v.complete();
    env.cfg.APPROVED_COMMISSION = 'new:500:2000-01-01T00:00:00Z';
    expect(await prepare()).toBeNull();
    expect(await summary()).toMatchObject({
      pendingGross: '123.45',
      available: '0.00',
      commissionStatus: 'PENDING_BUSINESS_APPROVAL',
    });
  });
  it.each([345, 12345])('blocks allocation after %i refunded minor units', async (n) => {
    const v = await f.visitPayment();
    await v.complete();
    await refund(v.ref, n);
    expect(await prepare()).toBeNull();
    expect(await summary()).toMatchObject({
      available: '0.00',
      reviewGross: '123.45',
      refunded: n === 345 ? '3.45' : '123.45',
    });
  });
  it('serializes refund and allocation so the result cannot be dispatched', async () => {
    const v = await f.visitPayment();
    await v.complete();
    const [id] = await Promise.all([prepare(), refund(v.ref, 500)]);
    if (id) await expect(admin.decide(f.adminActor, id, 'approved')).rejects.toThrow();
    expect((await summary()).available).toBe('0.00');
  });
  it('reverses failed reservation and only retries a confirmed failure once on Wednesday', async () => {
    const { id } = await setup();
    env.rail.mode = 'failed';
    expect(await admin.payout(f.adminActor, id)).toBe('failed');
    const jobs = env.module.get(SettlementScheduler);
    await jobs.run(window.cutoff, f.doctorId);
    expect(env.rail.calls).toBe(1);
    env.rail.mode = 'paid';
    await jobs.run(window.retry, f.doctorId);
    await jobs.run(window.retry, f.doctorId);
    expect(env.rail.calls).toBe(2);
    expect((await summary()).paid).toBe('111.10');
    expect(await f.db.financeEntry.count({ where: { settlementId: id, kind: 'reversal' } })).toBe(
      1,
    );
    await check.checkBatch(id);
    expect(await f.db.settlementIssue.count({ where: { sourceId: id } })).toBe(0);
  });
  it.each(['mismatch', 'timeout', 'unknown'] as const)(
    'reconciles %s by inquiry without resubmission',
    async (mode) => {
      const { id, ref } = await setup();
      env.rail.mode = mode;
      expect(await admin.payout(f.adminActor, id)).toBe('processing');
      await expect(admin.payout(f.adminActor, id)).rejects.toThrow();
      const a = await f.db.payoutAttempt.findFirstOrThrow({ where: { settlementId: id } });
      if (mode === 'unknown') {
        await refund(ref, 500);
        expect(await admin.recover(id)).toBe('processing');
        expect(
          await f.db.settlementIssue.count({
            where: { sourceId: id, reason: 'refund_processing' },
          }),
        ).toBe(1);
        env.rail.records.get(a.id)!.outcome = 'paid';
      }
      await Promise.all([admin.recover(id), admin.recover(id)]);
      expect((await summary()).paid).toBe('111.10');
      expect(env.rail.calls).toBe(1);
    },
  );
  it('protects immutable journal and rolls back a failed write', async () => {
    const v = await f.visitPayment();
    await v.complete();
    const row = await f.db.financeEntry.findFirstOrThrow({
      where: { paymentId: v.paymentId, kind: 'earning' },
    });
    await expect(
      f.db.financeEntry.update({ where: { id: row.id }, data: { amount: 1 } }),
    ).rejects.toThrow();
    await expect(
      f.db.$transaction(async (tx) => {
        await issue(tx, v.paymentId, 'test_rollback');
        throw new Error('Abort');
      }),
    ).rejects.toThrow('Abort');
    expect(await f.db.settlementIssue.count({ where: { sourceId: v.paymentId } })).toBe(0);
  });
  it('compensates a reviewed accrual exactly once without replacing original evidence', async () => {
    const v = await f.visitPayment();
    await v.complete();
    await issue(f.db, v.paymentId, 'invalid_earning');
    await check.compensate(f.adminActor, v.paymentId);
    await check.compensate(f.adminActor, v.paymentId);
    expect(await summary()).toMatchObject({
      corrections: '-111.10',
      gross: '123.45',
      available: '0.00',
    });
    expect(await prepare()).toBeNull();
  });
  it('recovers the missed cutoff and deduplicates scheduler execution', async () => {
    const v = await f.visitPayment();
    await v.complete();
    const jobs = env.module.get(SettlementScheduler);
    env.cfg.SETTLEMENT_CUTOFF = undefined;
    await jobs.run(window.retry, f.doctorId);
    expect(await f.db.settlement.count({ where: { doctorId: f.doctorId } })).toBe(0);
    env.cfg.SETTLEMENT_CUTOFF = '09:00';
    await Promise.all([jobs.run(window.retry, f.doctorId), jobs.run(window.retry, f.doctorId)]);
    expect(await f.db.settlement.count({ where: { doctorId: f.doctorId } })).toBe(1);
  });
  it('preserves accrued funds after Pro expiry and flags a suspended payee', async () => {
    const { id } = await setup();
    await f.db.subscription.updateMany({
      where: { userId: f.doctorId },
      data: { status: 'expired' },
    });
    await f.db.user.update({ where: { id: f.doctorId }, data: { status: 'suspended' } });
    await expect(admin.payout(f.adminActor, id)).rejects.toThrow();
    await check.checkBatch(id);
    await check.checkBatch(id);
    expect(
      await f.db.settlementIssue.count({ where: { sourceId: id, reason: 'account_review' } }),
    ).toBe(1);
    expect((await summary()).gross).toBe('123.45');
  });
  it('flags an unknown transfer reference without creating a settlement', async () => {
    const id = randomUUID();
    await check.unknownConfirmation(id);
    await check.unknownConfirmation(id);
    expect(await f.db.settlementIssue.count({ where: { sourceId: id } })).toBe(1);
  });
});
