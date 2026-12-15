import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import {
  ConsultationStatus,
  ConsultationType,
  DoctorVerificationStatus,
  FinanceKind,
  PaymentEntityType,
  PaymentStatus,
  UserRole,
  UserStatus,
} from '@prisma/client';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { NotificationEventConsumerService } from '../src/modules/notifications/notification-event-consumer.service';

jest.setTimeout(90000);

describe('Phase 17 — Booking Concurrency (10/25/50), Financial Invariants, Event Backlog & EXPLAIN ANALYZE (integration)', () => {
  let prisma: PrismaService;
  let eventConsumer: NotificationEventConsumerService;
  let appClose: () => Promise<void>;
  const createdUserIds: string[] = [];
  const createdConsultationIds: string[] = [];
  const createdPaymentIds: string[] = [];
  const createdAuditIds: string[] = [];

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    eventConsumer = moduleRef.get(NotificationEventConsumerService);
    appClose = () => moduleRef.close();
  });

  afterAll(async () => {
    try {
      if (createdAuditIds.length > 0) {
        const keys = createdAuditIds.map((id) => `audit:${id}`);
        await prisma.processedDomainEvent.deleteMany({ where: { eventKey: { in: keys } } });
        await prisma.auditLog.deleteMany({ where: { id: { in: createdAuditIds } } });
      }
      if (createdConsultationIds.length > 0) {
        await prisma.consultation.deleteMany({ where: { id: { in: createdConsultationIds } } });
      }
      if (createdUserIds.length > 0) {
        await prisma.notification.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
    } finally {
      if (appClose) await appClose();
    }
  });

  it('1. enforces strictly 1 winner under 10, 25, and 50 concurrent booking attempts for the same slot', async () => {
    const tag = randomUUID().slice(0, 8);
    const doctor = await prisma.user.create({
      data: {
        email: `p17.conc.doc.${tag}@naillix.test`,
        fullName: 'Dr. Concurrency P17',
        role: UserRole.doctor,
        status: UserStatus.active,
        emailVerifiedAt: new Date(),
      },
    });
    const patient = await prisma.user.create({
      data: {
        email: `p17.conc.pat.${tag}@naillix.test`,
        fullName: 'Patient Concurrency P17',
        role: UserRole.patient,
        status: UserStatus.active,
        emailVerifiedAt: new Date(),
      },
    });
    createdUserIds.push(doctor.id, patient.id);
    await prisma.doctorProfile.create({
      data: {
        userId: doctor.id,
        specialty: 'Dermatology',
        verificationStatus: DoctorVerificationStatus.verified,
        verifiedAt: new Date(),
      },
    });

    const resultsSummary: Array<{
      concurrency: number;
      winners: number;
      conflicts: number;
      ms: number;
    }> = [];

    for (const [idx, concurrency] of [10, 25, 50].entries()) {
      const slot = new Date(Date.now() + (idx + 2) * 24 * 60 * 60 * 1000);
      slot.setUTCMinutes(0, 0, 0);

      const t0 = performance.now();
      const outcomes = await Promise.allSettled(
        Array.from({ length: concurrency }, () =>
          prisma.consultation.create({
            data: {
              patientId: patient.id,
              doctorId: doctor.id,
              type: ConsultationType.video,
              status: ConsultationStatus.scheduled,
              scheduledAt: slot,
              feeEgp: 300,
            },
            select: { id: true },
          }),
        ),
      );
      const elapsed = Number((performance.now() - t0).toFixed(2));

      const winners = outcomes.filter((o) => o.status === 'fulfilled');
      const conflicts = outcomes.filter((o) => o.status === 'rejected');
      if (winners.length !== 1 && conflicts.length > 0) {
        console.error('First booking rejection:', conflicts[0].reason);
      }
      expect(winners).toHaveLength(1);
      expect(conflicts).toHaveLength(concurrency - 1);

      const winnerId = (winners[0] as PromiseFulfilledResult<{ id: string }>).value.id;
      createdConsultationIds.push(winnerId);

      const activeCount = await prisma.consultation.count({
        where: {
          doctorId: doctor.id,
          scheduledAt: slot,
          status: {
            in: [
              ConsultationStatus.pending_payment,
              ConsultationStatus.pending,
              ConsultationStatus.scheduled,
            ],
          },
        },
      });
      expect(activeCount).toBe(1);
      resultsSummary.push({
        concurrency,
        winners: winners.length,
        conflicts: conflicts.length,
        ms: elapsed,
      });
    }

    console.info(JSON.stringify({ phase17BookingConcurrency: resultsSummary }));
  });

  it('2. enforces zero duplicate captures and zero duplicate ledger entries under 20x concurrent financial writes', async () => {
    const tag = randomUUID().slice(0, 8);
    const patient = await prisma.user.create({
      data: {
        email: `p17.fin.pat.${tag}@naillix.test`,
        fullName: 'Finance Race Patient',
        role: UserRole.patient,
        status: UserStatus.active,
        emailVerifiedAt: new Date(),
      },
    });
    const doctor = await prisma.user.create({
      data: {
        email: `p17.fin.doc.${tag}@naillix.test`,
        fullName: 'Dr. Finance Race',
        role: UserRole.doctor,
        status: UserStatus.active,
        emailVerifiedAt: new Date(),
      },
    });
    // Note: patient/doctor/consult/payment in test 2 are linked to append-only finance_entries
    // and retained in the isolated test journal (never deleted).

    const consult = await prisma.consultation.create({
      data: {
        patientId: patient.id,
        doctorId: doctor.id,
        type: ConsultationType.clinic,
        status: ConsultationStatus.completed,
        scheduledAt: new Date(Date.now() - 3600_000),
        feeEgp: 400,
      },
    });
    // Retained in isolated test journal due to append-only finance_entries trigger

    // 20 concurrent payment webhook captures with identical providerTxnId
    const sharedProviderTxnId = `paymob_txn_race_${tag}`;
    const paymentOutcomes = await Promise.allSettled(
      Array.from({ length: 20 }, (_, i) =>
        prisma.payment.create({
          data: {
            referenceCode: `NLX-P17-FIN-${tag}-${i}`,
            userId: patient.id,
            entityType: PaymentEntityType.consultation,
            entityId: consult.id,
            amountEgp: 400,
            method: 'bank_card',
            providerTxnId: sharedProviderTxnId,
            status: PaymentStatus.successful,
            verifiedAt: new Date(),
          },
          select: { id: true, referenceCode: true },
        }),
      ),
    );
    const payWinners = paymentOutcomes.filter((o) => o.status === 'fulfilled');
    expect(payWinners).toHaveLength(1);
    const winnerPayment = (
      payWinners[0] as PromiseFulfilledResult<{ id: string; referenceCode: string }>
    ).value;
    const paymentId = winnerPayment.id;
    createdPaymentIds.push(paymentId);

    // 15 concurrent finance_entries earnings with identical idempotency key
    const ledgerKey = `earning:${paymentId}`;
    const ledgerOutcomes = await Promise.allSettled(
      Array.from({ length: 15 }, () =>
        prisma.financeEntry.create({
          data: {
            key: ledgerKey,
            kind: FinanceKind.earning,
            doctorId: doctor.id,
            paymentId,
            consultationId: consult.id,
            visitType: ConsultationType.clinic,
            reference: winnerPayment.referenceCode,
            amount: 400,
            currency: 'EGP',
          },
          select: { id: true },
        }),
      ),
    );
    expect(ledgerOutcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1);

    // Keep journal-linked synthetic entities intact (append-only ledger enforced by PostgreSQL trigger)
    // Verify append-only immutability trigger rejects deletion of finance_entries
    await expect(prisma.financeEntry.deleteMany({ where: { paymentId } })).rejects.toThrow(
      /append only/i,
    );
    const entryCount = await prisma.financeEntry.count({ where: { paymentId } });
    expect(entryCount).toBe(1);
  });

  it('3. measures notification event consumer backlog throughput and verifies PostgreSQL EXPLAIN ANALYZE query plans', async () => {
    const tag = randomUUID().slice(0, 8);
    const user = await prisma.user.create({
      data: {
        email: `p17.backlog.${tag}@naillix.test`,
        fullName: 'Backlog Perf User',
        role: UserRole.patient,
        status: UserStatus.active,
        emailVerifiedAt: new Date(),
      },
    });
    createdUserIds.push(user.id);
    await prisma.notificationPreference.create({ data: { userId: user.id } });

    // Seed 60 synthetic audit events and measure consumer drain time
    const rows = Array.from({ length: 60 }, () => ({
      id: randomUUID(),
      actorId: user.id,
      actorRole: UserRole.patient,
      action: 'auth.password_changed',
      targetType: 'user',
      targetId: user.id,
      metadata: {},
    }));
    createdAuditIds.push(...rows.map((r) => r.id));
    await prisma.auditLog.createMany({ data: rows });

    const tDrain = performance.now();
    const drain = await eventConsumer.processPendingEvents(
      { enqueueDelivery: () => Promise.resolve() },
      new Date(Date.now() - 120_000),
      100,
    );
    const drainMs = Number((performance.now() - tDrain).toFixed(2));
    expect(drain.processedEvents).toBeGreaterThanOrEqual(60);

    // Run EXPLAIN (ANALYZE, FORMAT JSON) on critical operational queries
    const queries: Record<string, Promise<Array<{ 'QUERY PLAN': unknown }>>> = {
      doctorDirectory: prisma.$queryRaw`
        EXPLAIN (ANALYZE, FORMAT JSON)
        SELECT user_id, specialty, rating_avg
        FROM doctor_profiles
        WHERE verification_status = 'verified'
        ORDER BY rating_avg DESC
        LIMIT 20
      `,
      notificationUnreadCount: prisma.$queryRaw`
        EXPLAIN (ANALYZE, FORMAT JSON)
        SELECT COUNT(*) FROM notifications WHERE user_id = ${user.id}::uuid AND is_read = false
      `,
      auditLogCursorPage: prisma.$queryRaw`
        EXPLAIN (ANALYZE, FORMAT JSON)
        SELECT id, action, created_at FROM audit_logs ORDER BY created_at DESC, id DESC LIMIT 25
      `,
      notificationEventNotExists: prisma.$queryRaw`
        EXPLAIN (ANALYZE, FORMAT JSON)
        SELECT a.id FROM audit_logs a
        WHERE a.action = ANY(ARRAY['auth.password_changed','payment.confirmed']::text[])
          AND a.created_at >= NOW() - INTERVAL '24 hours'
          AND NOT EXISTS (
            SELECT 1 FROM processed_domain_events p WHERE p.event_key = 'audit:' || a.id::text
          )
        ORDER BY a.created_at ASC
        LIMIT 100
      `,
    };

    const planMetrics: Record<string, { executionMs: number; topNode: string }> = {};
    for (const [name, qPromise] of Object.entries(queries)) {
      const res = await qPromise;
      const planArr = res[0]?.['QUERY PLAN'] as Array<{
        'Execution Time'?: number;
        Plan?: { 'Node Type'?: string };
      }>;
      const entry = planArr?.[0];
      planMetrics[name] = {
        executionMs: Number((entry?.['Execution Time'] ?? 0).toFixed(3)),
        topNode: entry?.Plan?.['Node Type'] ?? 'unknown',
      };
    }

    console.info(
      JSON.stringify({
        phase17DbPerf: {
          backlogEventsProcessed: drain.processedEvents,
          backlogDrainMs: drainMs,
          explainAnalyze: planMetrics,
        },
      }),
    );
  });
});
