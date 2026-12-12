import type { CheckoutInput } from '../src/modules/payments/payment.dto';
import { randomUUID } from 'node:crypto';
import type { TestingModule } from '@nestjs/testing';
import { PaymentsService } from '../src/modules/payments/payments.service';
import { PaymentReconciliationService } from '../src/modules/payments/payment-reconciliation.service';
import { RefundService } from '../src/modules/payments/refund.service';
import { expireHold } from '../src/modules/appointments/booking-events';
import { AppointmentsService } from '../src/modules/appointments/appointments.service';
import { FixtureProvider, paymentFixture, paymentModule, signature } from './payment-fixture';
import type { Transaction } from '../src/modules/payments/payment-policy';
describe('Payment ledger against isolated PostgreSQL', () => {
  let app: TestingModule,
    f: Awaited<ReturnType<typeof paymentFixture>>,
    provider: FixtureProvider,
    pay: PaymentsService,
    rec: PaymentReconciliationService,
    refund: RefundService;
  beforeAll(async () => {
    ({ module: app, provider } = await paymentModule());
    f = await paymentFixture(app);
    pay = app.get(PaymentsService);
    rec = app.get(PaymentReconciliationService);
    refund = app.get(RefundService);
  });
  afterAll(async () => {
    await f?.cleanup();
    await app?.close();
  });
  const hook = (t: Transaction): Promise<void> =>
    rec.webhook({ type: 'TRANSACTION', obj: t }, signature(t));
  async function fresh(): Promise<{ input: CheckoutInput; reference: string; t: Transaction }> {
    const input = await f.booking();
    const { reference } = await pay.checkout(f.patient.actor, input);
    return { input, reference, t: provider.events.get(reference)! };
  }
  it('reserves one intention for concurrent retries and rejects key conflicts', async () => {
    const input = await f.booking();
    const count = provider.creates;
    const results = await Promise.all([
      pay.checkout(f.patient.actor, input),
      pay.checkout(f.patient.actor, input),
    ]);
    expect(results[0].reference).toBe(results[1].reference);
    expect(provider.creates - count).toBe(1);
    await expect(pay.checkout(f.patient.actor, { ...input, method: 'valu' })).rejects.toThrow(
      'Conflicting',
    );
  });
  it('records uncertain intention and recovers by immutable merchant reference', async () => {
    const input = await f.booking();
    provider.timeout = true;
    try {
      await expect(pay.checkout(f.patient.actor, input)).rejects.toThrow('Checkout unavailable');
    } finally {
      provider.timeout = false;
    }
    const p = await f.db.payment.findFirstOrThrow({ where: { entityId: input.consultationId } });
    expect(p.reviewReason).toBe('intention_unknown');
    await rec.reconcile(p.referenceCode, f.admin.id);
    expect((await pay.detail(p.referenceCode)).status).toBe('successful');
  });
  it.each(['amount_cents', 'currency', 'integration_id', 'is_live', 'owner'] as const)(
    'holds mismatched %s for review',
    async (key) => {
      const { reference, t } = await fresh();
      Object.assign(t, { [key]: key === 'currency' ? 'USD' : key === 'is_live' ? true : 1 });
      await rec.reconcile(reference, f.admin.id);
      expect(await pay.detail(reference)).toMatchObject({
        status: 'pending',
        reviewReason: 'transaction_mismatch',
      });
    },
  );
  it('records invoices and booking entitlement once across concurrent confirmations', async () => {
    const { t, input, reference } = await fresh();
    await Promise.all([hook(t), hook(t), rec.reconcile(reference, f.admin.id)]);
    const p = await pay.detail(reference);
    expect(p.status).toBe('successful');
    expect(await f.db.invoice.count({ where: { paymentId: p.id } })).toBe(1);
    expect(
      await f.db.consultation.findUnique({ where: { id: input.consultationId } }),
    ).toMatchObject({ status: 'pending', bookingVersion: 1 });
    t.success = false;
    await hook(t);
    expect(await pay.detail(reference)).toMatchObject({
      status: 'successful',
      reviewReason: 'capture_state_conflict',
    });
  });
  it('keeps declined payment pending doctor access until a verified capture', async () => {
    const { t, input, reference } = await fresh();
    t.success = false;
    await hook(t);
    expect((await pay.detail(reference)).status).toBe('failed');
    expect(
      (await f.db.consultation.findUniqueOrThrow({ where: { id: input.consultationId } })).status,
    ).toBe('pending_payment');
  });
  it.each(['expiration', 'cancellation', 'rebooked'])(
    'preserves %s outcome when capture arrives',
    async (policy) => {
      const { t, input, reference } = await fresh();
      const id = input.consultationId;
      if (policy === 'cancellation') {
        const appointments = app.get(AppointmentsService);
        const [cancellation, capture] = await Promise.allSettled([
          appointments.cancel(f.patient.actor, id, { version: 0 }),
          hook(t),
        ]);
        expect(capture.status).toBe('fulfilled');
        if (cancellation.status === 'rejected') {
          const current = await f.db.consultation.findUniqueOrThrow({ where: { id } });
          expect(current.status).toBe('pending');
          await appointments.cancel(f.patient.actor, id, { version: current.bookingVersion });
        }
      } else {
        await f.db.consultation.update({
          where: { id },
          data: { holdExpiresAt: new Date(Date.now() - 1000) },
        });
        if (policy === 'rebooked') {
          const c = await f.db.consultation.update({ where: { id }, data: { status: 'canceled' } });
          await f.db.consultation.create({
            data: {
              patientId: c.patientId,
              doctorId: c.doctorId,
              type: 'video',
              scheduledAt: c.scheduledAt,
              feeEgp: c.feeEgp,
            },
          });
        }
        await Promise.all([f.db.$transaction((tx) => expireHold(tx, id, new Date())), hook(t)]);
      }
      expect((await f.db.consultation.findUniqueOrThrow({ where: { id } })).status).toBe(
        'canceled',
      );
      expect((await pay.detail(reference)).status).toBe('successful');
      if (policy !== 'cancellation') expect((await pay.detail(reference)).verifiedAt).toBeNull();
    },
  );
  it('reserves one refund, applies partial and full totals, rejects excess and conflicting keys', async () => {
    const { reference, t } = await fresh();
    await hook(t);
    const actor = f.admin.id,
      i = { amountMinor: 2300, requestKey: randomUUID() };
    const count = provider.refunds;
    await Promise.all([refund.request(actor, reference, i), refund.request(actor, reference, i)]);
    expect(provider.refunds - count).toBe(1);
    expect((await pay.detail(reference)).refundedAmountEgp.toString()).toBe('23');
    await expect(refund.request(actor, reference, { ...i, amountMinor: 2 })).rejects.toThrow(
      'Conflicting',
    );
    await expect(
      refund.request(actor, reference, { requestKey: randomUUID(), amountMinor: 10046 }),
    ).rejects.toThrow();
    await refund.request(actor, reference, { requestKey: randomUUID(), amountMinor: 10045 });
    expect((await pay.detail(reference)).status).toBe('refunded');
  });
  it('audits a signed unknown transaction once and preserves unrelated bookings', async () => {
    const { reference, t } = await fresh();
    const orphan = {
      ...t,
      id: t.id + 1,
      order: { ...t.order, id: t.order.id + 1, merchant_order_id: randomUUID() },
    };
    provider.events.set(orphan.order.merchant_order_id, orphan);
    const where = {
      action: 'payment.unmatched_transaction',
      metadata: { path: ['transaction'], equals: String(orphan.id) },
    };
    try {
      await Promise.all([hook(orphan), hook(orphan)]);
      expect(await f.db.auditLog.count({ where })).toBe(1);
      expect((await pay.detail(reference)).status).toBe('pending');
    } finally {
      await f.db.auditLog.deleteMany({ where });
    }
  });
  it('rejects cross-merchant evidence and preserves state on inquiry timeout', async () => {
    const { reference, t } = await fresh();
    provider.timeout = true;
    try {
      await expect(rec.reconcile(reference, f.admin.id)).rejects.toThrow('inquiry unavailable');
    } finally {
      provider.timeout = false;
    }
    t.order.merchant.id = 10;
    await hook(t);
    expect(await pay.detail(reference)).toMatchObject({
      status: 'pending',
      reviewReason: 'merchant_or_integration_mismatch',
    });
  });
  it('reconciles a signed child refund against its captured parent', async () => {
    const { reference, t } = await fresh();
    await hook(t);
    const child = {
      ...t,
      id: t.id + 2,
      amount_cents: 20,
      is_refund: true,
      has_parent_transaction: true,
      parent_transaction: t.id,
    };
    provider.events.set('child-' + reference, child);
    t.refunded_amount_cents = 20;
    t.is_refunded = true;
    await hook(child);
    await hook(child);
    const p = await f.db.payment.findUniqueOrThrow({ where: { referenceCode: reference } });
    expect(p.providerRefundTxnId).toBe(String(child.id));
    expect(p.refundedAmountEgp.toString()).toBe('0.2');
    expect(
      await f.db.auditLog.count({ where: { targetId: p.id, action: 'payment.refunded' } }),
    ).toBe(1);
  });
  it('retains uncertain refunds until inquiry confirms the original capture', async () => {
    const { reference, t } = await fresh();
    await hook(t);
    provider.refundTimeout = true;
    try {
      expect(
        await refund.request(f.admin.id, reference, { requestKey: randomUUID(), amountMinor: 30 }),
      ).toMatchObject({ status: 'review' });
    } finally {
      provider.refundTimeout = false;
    }
    await expect(
      refund.request(f.admin.id, reference, { requestKey: randomUUID(), amountMinor: 3 }),
    ).rejects.toThrow();
    t.refunded_amount_cents = 30;
    await hook(t);
    expect((await pay.detail(reference)).refunds[0].status).toBe('confirmed');
  });
});
