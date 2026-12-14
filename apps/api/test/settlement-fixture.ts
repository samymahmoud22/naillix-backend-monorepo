import { sealBank } from '../src/modules/settlements/bank.service';
import { randomBytes, randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { validateEnv } from '../src/common/config/env.validation';
import { JwtAuthGuard } from '../src/common/guards/jwt-auth.guard';
import { TokenSessionService } from '../src/modules/auth/token-session.service';
import { PaymentProviderPort } from '../src/modules/payments/payment-provider';
import { PaymentReconciliationService } from '../src/modules/payments/payment-reconciliation.service';
import { PaymentsService } from '../src/modules/payments/payments.service';
import { ConsultationsService } from '../src/modules/consultations/consultations.service';
import { AppointmentsService } from '../src/modules/appointments/appointments.service';
import {
  PayoutProviderPort,
  type Transfer,
  type Result,
} from '../src/modules/settlements/payout-provider';
import { FixtureProvider, paymentFixture, signature, secret } from './payment-fixture';
import { chatIsolation } from './chat-fixture';

export class TestRail extends PayoutProviderPort {
  enabled = true;
  calls = 0;
  mode: 'timeout' | 'unknown' | 'failed' | 'paid' | 'mismatch' = 'paid';
  records = new Map<string, Result>();
  submit(t: Transfer): Promise<Result> {
    this.calls++;
    if (this.records.has(t.reference)) throw Error('Resubmitted');
    const result: Result = {
      ...t,
      outcome: this.mode === 'failed' ? 'failed' : this.mode === 'unknown' ? 'unknown' : 'paid',
      confirmation: 'test-' + t.reference,
    };
    this.records.set(t.reference, result);
    if (this.mode === 'timeout') throw Error('Synthetic timeout');
    return Promise.resolve(this.mode === 'mismatch' ? { ...result, amount: '0.00' } : result);
  }
  inquire(t: Transfer): Promise<Result> {
    return Promise.resolve(this.records.get(t.reference) ?? { ...t, outcome: 'unknown' });
  }
}
type TestSettings = Omit<ReturnType<typeof validateEnv>, 'PAYMOB_MODE'> & {
  PAYMOB_MODE: string;
  BANK_ENCRYPTION_KEY: string;
};
export const settings = (): TestSettings => ({
  ...validateEnv(process.env),
  PAYMOB_MODE: 'sandbox',
  PAYMOB_HMAC_SECRET: secret,
  PAYMOB_OWNER_ID: '9',
  PAYMOB_MERCHANT_ID: '11',
  APPROVED_COMMISSION: 'fixture:1000:2000-01-01T00:00:00Z',
  SETTLEMENT_CUTOFF: '09:00',
  BANK_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
  SETTLEMENT_REVIEWERS: '',
  SETTLEMENT_APPROVERS: '',
  SETTLEMENT_OPERATORS: '',
});
export async function financeModule(): Promise<{
  module: import('@nestjs/testing').TestingModule;
  rail: TestRail;
  cfg: ReturnType<typeof settings>;
}> {
  chatIsolation();
  const rail = new TestRail(),
    cfg = settings();
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ConfigService)
    .useValue(new ConfigService(cfg))
    .overrideProvider(PaymentProviderPort)
    .useValue(new FixtureProvider())
    .overrideProvider(PayoutProviderPort)
    .useValue(rail)
    .compile();
  return { module, rail, cfg };
}
type Base = Awaited<ReturnType<typeof paymentFixture>>;
export type FinanceFixture = Base & {
  doctorId: string;
  token: string;
  adminActor: Base['doctor']['actor'];
  visitPayment: (
    realBooking?: boolean,
  ) => Promise<{ id: string; ref: string; paymentId: string; complete: () => Promise<void> }>;
};
export async function financeFixture(
  app: INestApplicationContext,
  cfg: ReturnType<typeof settings>,
): Promise<FinanceFixture> {
  const f = await paymentFixture(app);
  const { doctor, patient, db, admin } = f,
    doctorId = doctor.actor.id;
  const token = (await app.get(TokenSessionService).createSessionAndTokens(admin, false, {}))
    .accessToken;
  await db.consultation.update({ where: { id: f.visit.id }, data: { status: 'canceled' } });
  const adminActor = await app.get(JwtAuthGuard).authenticate(token);
  cfg.SETTLEMENT_REVIEWERS = cfg.SETTLEMENT_APPROVERS = cfg.SETTLEMENT_OPERATORS = admin.id;
  cfg.APPROVED_COMMISSION = 'fixture:1000:2000-01-01T00:00:00Z';
  cfg.SETTLEMENT_CUTOFF = '09:00';
  await db.doctorProfile.update({
    where: { userId: doctorId },
    data: {
      payoutBankLast4: '0000',
      payoutBankIbanEnc: sealBank(
        'EG' + String(98 - Number(141600n % 97n)).padStart(2, '0') + '0'.repeat(25),
        doctorId,
        cfg.BANK_ENCRYPTION_KEY,
      ),
      videoFeeEgp: '123.45',
    },
  });
  async function visitPayment(realBooking = false): ReturnType<FinanceFixture['visitPayment']> {
    let id: string;
    if (realBooking) {
      const at = new Date(Date.now() + 86400000);
      at.setUTCHours(10, 0, 0, 0);
      await db.user.update({ where: { id: doctorId }, data: { timezone: 'UTC' } });
      await db.doctorAvailability.create({
        data: {
          doctorId,
          dayOfWeek: at.getUTCDay(),
          startTime: new Date('1970-01-01T10:00:00Z'),
          endTime: new Date('1970-01-01T11:00:00Z'),
        },
      });
      const booked = await app
        .get(AppointmentsService)
        .create(
          patient.actor,
          { doctorId, type: 'video', scheduledAt: at.toISOString() },
          randomUUID(),
        );
      id = booked.appointment.id;
    } else id = (await f.booking()).consultationId;
    const payments = app.get(PaymentsService);
    const { reference: ref } = await payments.checkout(patient.actor, {
      consultationId: id,
      requestKey: randomUUID(),
      method: 'bank_card',
    });
    const t = app.get<FixtureProvider>(PaymentProviderPort).events.get(ref)!;
    await app
      .get(PaymentReconciliationService)
      .webhook({ type: 'TRANSACTION', obj: t }, signature(t));
    const p = await db.payment.findUniqueOrThrow({ where: { referenceCode: ref } });
    async function complete(): Promise<void> {
      const care = app.get(ConsultationsService);
      await care.change(doctor.actor, id, 'accept');
      // Advance only this synthetic appointment into the active visit window.
      await db.consultation.update({
        where: { id },
        data: { scheduledAt: new Date(Date.now() - 1000) },
      });
      await care.change(doctor.actor, id, 'start');
      await care.change(doctor.actor, id, 'complete', {
        impression: 'healthy',
        followUpInterval: 'none',
        notesForPatient: 'Synthetic',
      });
    }
    return { id, ref, paymentId: p.id, complete };
  }
  async function cleanup(): Promise<void> {
    const ids = (await db.settlement.findMany({ where: { doctorId } })).map((s) => s.id);
    await db.payoutAttempt.deleteMany({ where: { settlementId: { in: ids } } });
    await db.settlement.deleteMany({ where: { doctorId } });
    await db.auditLog.deleteMany({ where: { targetId: { in: [doctorId, ...ids] } } });
    await f.cleanup();
  }
  return { ...f, doctorId, token, adminActor, visitPayment, cleanup };
}
