import type { TestingModule } from '@nestjs/testing';
import type { User } from '@prisma/client';
import type { CheckoutInput } from '../src/modules/payments/payment.dto';
import { createHash, createHmac, randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { validateEnv } from '../src/common/config/env.validation';
import { PaymentProviderPort, type Intention } from '../src/modules/payments/payment-provider';
import type { Transaction } from '../src/modules/payments/payment-policy';
import { chatFixture } from './chat-fixture';
export const secret = 'synthetic-fixture-signature-only';
export function signature(t: Transaction): string {
  const data = [
    t.amount_cents,
    t.created_at,
    t.currency,
    t.error_occured,
    t.has_parent_transaction,
    t.id,
    t.integration_id,
    t.is_3d_secure,
    t.is_auth,
    t.is_capture,
    t.is_refunded,
    t.is_standalone_payment,
    t.is_voided,
    t.order.id,
    t.owner,
    t.pending,
    t.source_data.pan,
    t.source_data.sub_type,
    t.source_data.type,
    t.success,
  ];
  return createHmac('sha512', secret).update(data.join('')).digest('hex');
}
export class FixtureProvider extends PaymentProviderPort {
  events = new Map<string, Transaction>();
  creates = 0;
  refunds = 0;
  timeout = false;
  refundTimeout = false;
  integration(): number {
    return 7;
  }
  async create(i: Intention): Promise<{ order: string; url: string }> {
    this.creates++;
    const id = createHash('sha256').update(i.ref).digest().readUIntBE(0, 6) || 1;
    const t: Transaction = {
      id,
      amount_cents: i.amount,
      currency: 'EGP',
      created_at: '2026-01-01T00:00:00',
      success: true,
      pending: false,
      error_occured: false,
      has_parent_transaction: false,
      integration_id: 7,
      is_3d_secure: true,
      is_auth: false,
      is_capture: false,
      is_refunded: false,
      is_standalone_payment: true,
      is_voided: false,
      order: { id, merchant: { id: 11 }, merchant_order_id: i.ref },
      owner: 9,
      source_data: { type: 'card', sub_type: 'MasterCard', pan: '2345' },
      is_live: false,
      is_void: false,
      is_refund: false,
      refunded_amount_cents: 0,
    };
    this.events.set(i.ref, t);
    if (this.timeout) throw Error('Synthetic timeout');
    return Promise.resolve({ order: String(id), url: 'https://checkout.invalid/' + i.ref });
  }
  inquire(ref: string, order: string | null, txn?: string): Promise<Transaction> {
    const t = txn
      ? [...this.events.values()].find((v) => String(v.id) === txn)
      : this.events.get(ref);
    if (!t || (order && String(t.order.id) !== order) || this.timeout)
      throw Error('Synthetic inquiry unavailable');
    return Promise.resolve(structuredClone(t));
  }
  refund(txn: string, cents: number): Promise<string> {
    this.refunds++;
    if (this.refundTimeout) throw Error('Synthetic timeout');
    const t = [...this.events.values()].find((e) => String(e.id) === txn)!;
    t.refunded_amount_cents = (t.refunded_amount_cents ?? 0) + cents;
    t.is_refunded = true;
    return Promise.resolve(String(t.id) + '-' + String(t.refunded_amount_cents));
  }
}
export async function paymentModule(): Promise<{
  module: TestingModule;
  provider: FixtureProvider;
}> {
  const provider = new FixtureProvider();
  const cfg = {
    ...validateEnv(process.env),
    PAYMOB_OWNER_ID: '9',
    PAYMOB_MERCHANT_ID: '11',
    PAYMOB_MODE: 'sandbox',
    PAYMOB_HMAC_SECRET: secret,
  };
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ConfigService)
    .useValue(new ConfigService(cfg))
    .overrideProvider(PaymentProviderPort)
    .useValue(provider)
    .compile();
  return { module, provider };
}
export async function paymentFixture(
  app: INestApplicationContext,
): Promise<
  Awaited<ReturnType<typeof chatFixture>> & { admin: User; booking: () => Promise<CheckoutInput> }
> {
  const f = await chatFixture(app);
  const { db, patient, doctor } = f;
  await db.user.update({ where: { id: patient.actor.id }, data: { phone: '01000000000' } });
  const admin = await db.user.create({
    data: {
      email: randomUUID() + '@naillix.test',
      role: 'admin',
      fullName: 'Synthetic administrator',
      emailVerifiedAt: new Date(),
    },
  });
  let counter = 0;
  async function booking(): Promise<CheckoutInput> {
    const visit = await db.consultation.create({
      data: {
        patientId: patient.actor.id,
        doctorId: doctor.actor.id,
        type: 'video',
        scheduledAt: new Date(Date.now() + ++counter * 3600000),
        holdExpiresAt: new Date(Date.now() + 300000),
        feeEgp: '123.45',
      },
    });
    return { consultationId: visit.id, method: 'bank_card' as const, requestKey: randomUUID() };
  }
  async function cleanup(): Promise<void> {
    const ps = await db.payment.findMany({
      where: { userId: patient.actor.id },
      select: { id: true, entityId: true },
    });
    await db.auditLog.deleteMany({
      where: { targetId: { in: ps.flatMap((p) => [p.id, p.entityId]) } },
    });
    await db.paymentRefund.deleteMany({ where: { paymentId: { in: ps.map((p) => p.id) } } });
    await db.invoice.deleteMany({ where: { userId: patient.actor.id } });
    await db.consultation.deleteMany({
      where: { patientId: patient.actor.id, id: { not: f.visit.id } },
    });
    await db.auditLog.deleteMany({ where: { actorId: admin.id } });
    await db.user.delete({ where: { id: admin.id } });
    await f.cleanup();
  }
  return { ...f, admin, booking, cleanup };
}
