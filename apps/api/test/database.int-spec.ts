import { Test, TestingModule } from '@nestjs/testing';
import {
  AiScanStatus,
  Consultation,
  ConsultationStatus,
  ConsultationType,
  DoctorVerificationStatus,
  PaymentChannel,
  PaymentEntityType,
  PaymentStatus,
  Prisma,
  UserRole,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { seedDatabase } from '../prisma/seed';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/common/prisma/prisma.service';

describe('Phase 02 — PostgreSQL & Prisma Integration Suite', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;

  const createdConsultationIds: string[] = [];
  const createdPaymentIds: string[] = [];
  const createdPaymentMethodIds: string[] = [];
  const createdScanIds: string[] = [];
  const createdUserIds: string[] = [];

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    prisma = moduleRef.get<PrismaService>(PrismaService);
    await prisma.onModuleInit();
  });

  afterAll(async () => {
    // Clean up synthetic records created specifically by integration tests
    if (createdConsultationIds.length > 0) {
      await prisma.consultation.deleteMany({
        where: { id: { in: createdConsultationIds } },
      });
    }
    if (createdPaymentIds.length > 0) {
      await prisma.payment.deleteMany({
        where: { id: { in: createdPaymentIds } },
      });
    }
    if (createdPaymentMethodIds.length > 0) {
      await prisma.paymentMethodRecord.deleteMany({
        where: { id: { in: createdPaymentMethodIds } },
      });
    }
    if (createdScanIds.length > 0) {
      await prisma.nailScan.deleteMany({
        where: { id: { in: createdScanIds } },
      });
    }
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
    }

    await moduleRef.close();
  });

  const createSyntheticUser = async (role: UserRole): Promise<{ id: string; email: string }> => {
    const user = await prisma.user.create({
      data: {
        email: `int.${role}.${randomUUID()}@naillix.test`,
        role,
        fullName: `Synthetic ${role} Fixture`,
      },
    });
    createdUserIds.push(user.id);
    return user;
  };

  it('1. verifies all 23 schema tables and custom partial unique indexes exist in PostgreSQL', async () => {
    const tables = await prisma.$queryRaw<Array<{ table_name: string }>>`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    `;
    const tableNames = tables.map((t) => t.table_name);

    const expectedTables = [
      'users',
      'oauth_accounts',
      'otp_codes',
      'refresh_tokens',
      'password_history',
      'patient_profiles',
      'doctor_profiles',
      'doctor_documents',
      'doctor_availability',
      'nail_scans',
      'scan_images',
      'scan_reviews',
      'consultations',
      'consultation_notes',
      'consultation_ratings',
      'conversations',
      'messages',
      'notifications',
      'notification_preferences',
      'plans',
      'payment_methods',
      'subscriptions',
      'payments',
      'invoices',
      'settlements',
      'settlement_items',
      'audit_logs',
    ];

    for (const expected of expectedTables) {
      expect(tableNames).toContain(expected);
    }

    const partialIndexes = await prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND indexname IN ('uq_doctor_active_slot', 'uq_user_default_payment_method')
    `;
    expect(partialIndexes.map((i) => i.indexname).sort()).toEqual([
      'uq_doctor_active_slot',
      'uq_user_default_payment_method',
    ]);
  });

  it('2. validates idempotent synthetic seed data and unconfirmed configurable plan pricing', async () => {
    const firstRun = await seedDatabase(prisma);
    const secondRun = await seedDatabase(prisma);

    expect(firstRun.plansCount).toBe(5);
    expect(secondRun.plansCount).toBe(5);

    const plans = await prisma.plan.findMany();
    expect(plans.length).toBeGreaterThanOrEqual(5);
    // Ensure pricing is explicitly marked unconfirmed ([PENDING PEND-02])
    for (const plan of plans) {
      expect(plan.isPriceConfirmed).toBe(false);
    }

    const seededUsers = await prisma.user.findMany({
      where: {
        email: {
          in: [
            'admin.synthetic@naillix.test',
            'doctor.verified.synthetic@naillix.test',
            'doctor.pending.synthetic@naillix.test',
            'patient.synthetic@naillix.test',
          ],
        },
      },
    });
    expect(seededUsers).toHaveLength(4);
    for (const u of seededUsers) {
      expect(u.passwordHash).toBeNull();
    }
  });

  it('3. enforces foreign key ON DELETE CASCADE for ephemeral profiles and ON DELETE RESTRICT for clinical/financial ledgers', async () => {
    // 3a. Ephemeral user with PatientProfile cascades cleanly
    const ephemeralUser = await prisma.user.create({
      data: {
        email: `cascade.${randomUUID()}@naillix.test`,
        role: UserRole.patient,
        fullName: 'Cascade Test User',
        patientProfile: {
          create: {
            allergies: ['SyntheticTest'],
          },
        },
      },
    });

    await prisma.user.delete({ where: { id: ephemeralUser.id } });
    const orphanProfile = await prisma.patientProfile.findUnique({
      where: { userId: ephemeralUser.id },
    });
    expect(orphanProfile).toBeNull();

    // 3b. User owning a NailScan or Payment cannot be hard-deleted (ON DELETE RESTRICT -> P2003)
    const protectedPatient = await createSyntheticUser(UserRole.patient);
    const scan = await prisma.nailScan.create({
      data: {
        patientId: protectedPatient.id,
        aiStatus: AiScanStatus.healthy,
        aiConfidence: new Prisma.Decimal('91.50'),
      },
    });
    createdScanIds.push(scan.id);

    await expect(prisma.user.delete({ where: { id: protectedPatient.id } })).rejects.toMatchObject({
      code: 'P2003',
    });
  });

  it('4. enforces unique constraints, partial default-card index, and SQL CHECK constraints', async () => {
    const user = await createSyntheticUser(UserRole.patient);

    // Duplicate email rejected (P2002)
    await expect(
      prisma.user.create({
        data: {
          email: user.email,
          role: UserRole.patient,
          fullName: 'Duplicate Email',
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    // Partial unique index on payment_methods (user_id) WHERE is_default = true
    const card1 = await prisma.paymentMethodRecord.create({
      data: {
        userId: user.id,
        paymobToken: `tok_syn_${randomUUID()}`,
        last4: '4242',
        expiryMonth: 12,
        expiryYear: 2029,
        isDefault: true,
      },
    });
    createdPaymentMethodIds.push(card1.id);

    await expect(
      prisma.paymentMethodRecord.create({
        data: {
          userId: user.id,
          paymobToken: `tok_syn_${randomUUID()}`,
          last4: '1111',
          expiryMonth: 10,
          expiryYear: 2029,
          isDefault: true,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    // Non-default second card succeeds
    const card2 = await prisma.paymentMethodRecord.create({
      data: {
        userId: user.id,
        paymobToken: `tok_syn_${randomUUID()}`,
        last4: '1111',
        expiryMonth: 10,
        expiryYear: 2029,
        isDefault: false,
      },
    });
    createdPaymentMethodIds.push(card2.id);

    // Paymob provider_txn_id webhook idempotency unique constraint
    const sharedTxnId = `paymob_txn_${randomUUID()}`;
    const p1 = await prisma.payment.create({
      data: {
        referenceCode: `NLX-TEST-${randomUUID().slice(0, 8)}`,
        userId: user.id,
        entityType: PaymentEntityType.ai_report,
        entityId: randomUUID(),
        amountEgp: new Prisma.Decimal('149.00'),
        method: PaymentChannel.bank_card,
        providerTxnId: sharedTxnId,
        status: PaymentStatus.successful,
      },
    });
    createdPaymentIds.push(p1.id);

    await expect(
      prisma.payment.create({
        data: {
          referenceCode: `NLX-TEST-${randomUUID().slice(0, 8)}`,
          userId: user.id,
          entityType: PaymentEntityType.ai_report,
          entityId: randomUUID(),
          amountEgp: new Prisma.Decimal('149.00'),
          method: PaymentChannel.bank_card,
          providerTxnId: sharedTxnId,
          status: PaymentStatus.successful,
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    // SQL CHECK constraint: doctor session_duration_min must be 15, 30, or 45
    const docUser = await createSyntheticUser(UserRole.doctor);
    await expect(
      prisma.doctorProfile.create({
        data: {
          userId: docUser.id,
          specialty: 'Dermatology',
          sessionDurationMin: 25,
        },
      }),
    ).rejects.toThrow(/chk_doctor_session_duration/);
  });

  it('5. guarantees ACID transaction commit and full rollback on failure via executeInTransaction', async () => {
    const rollbackEmail = `tx.rollback.${randomUUID()}@naillix.test`;

    await expect(
      prisma.executeInTransaction(async (tx) => {
        const tempUser = await tx.user.create({
          data: {
            email: rollbackEmail,
            role: UserRole.patient,
            fullName: 'Rollback Candidate',
          },
        });

        await tx.patientProfile.create({
          data: {
            userId: tempUser.id,
          },
        });

        throw new Error('Simulated downstream payment step failure');
      }),
    ).rejects.toThrow('Simulated downstream payment step failure');

    const rolledBackUser = await prisma.user.findUnique({
      where: { email: rollbackEmail },
    });
    expect(rolledBackUser).toBeNull();
  });

  it('6. prevents concurrent appointment double-booking and reschedule collisions while allowing re-booking after cancellation', async () => {
    const doctor = await createSyntheticUser(UserRole.doctor);
    await prisma.doctorProfile.create({
      data: {
        userId: doctor.id,
        specialty: 'Dermatology',
        verificationStatus: DoctorVerificationStatus.verified,
      },
    });

    const patients = await Promise.all(
      Array.from({ length: 5 }, () => createSyntheticUser(UserRole.patient)),
    );

    const contestedSlotUtc = new Date('2027-03-15T14:30:00.000Z');

    // 6a. Fire 5 concurrent booking transactions for the exact same (doctorId, scheduledAt)
    const bookingResults = await Promise.allSettled(
      patients.map((patient) =>
        prisma.executeInTransaction((tx) =>
          tx.consultation.create({
            data: {
              patientId: patient.id,
              doctorId: doctor.id,
              type: ConsultationType.video,
              status: ConsultationStatus.pending_payment,
              scheduledAt: contestedSlotUtc,
              durationMin: 30,
              feeEgp: new Prisma.Decimal('250.00'),
            },
          }),
        ),
      ),
    );

    const fulfilled = bookingResults.filter(
      (r): r is PromiseFulfilledResult<Consultation> => r.status === 'fulfilled',
    );
    const rejected = bookingResults.filter(
      (r): r is PromiseRejectedResult => r.status === 'rejected',
    );

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(4);
    createdConsultationIds.push(fulfilled[0].value.id);

    for (const rej of rejected) {
      expect(PrismaService.isUniqueConstraintViolation(rej.reason)).toBe(true);
    }

    // 6b. Cancel the winning consultation -> slot is freed for a new booking!
    await prisma.consultation.update({
      where: { id: fulfilled[0].value.id },
      data: {
        status: ConsultationStatus.canceled,
        canceledAt: new Date(),
      },
    });

    const rebooked = await prisma.consultation.create({
      data: {
        patientId: patients[1].id,
        doctorId: doctor.id,
        type: ConsultationType.clinic,
        status: ConsultationStatus.scheduled,
        scheduledAt: contestedSlotUtc,
        durationMin: 30,
        feeEgp: new Prisma.Decimal('500.00'),
      },
    });
    createdConsultationIds.push(rebooked.id);
    expect(rebooked.status).toBe(ConsultationStatus.scheduled);

    // 6c. Concurrent rescheduling collision onto a third target slot
    const slotA = new Date('2027-03-16T10:00:00.000Z');
    const slotB = new Date('2027-03-16T11:00:00.000Z');
    const targetRescheduleSlot = new Date('2027-03-17T15:00:00.000Z');

    const apptA = await prisma.consultation.create({
      data: {
        patientId: patients[2].id,
        doctorId: doctor.id,
        type: ConsultationType.video,
        status: ConsultationStatus.scheduled,
        scheduledAt: slotA,
        durationMin: 30,
        feeEgp: new Prisma.Decimal('250.00'),
      },
    });
    const apptB = await prisma.consultation.create({
      data: {
        patientId: patients[3].id,
        doctorId: doctor.id,
        type: ConsultationType.video,
        status: ConsultationStatus.scheduled,
        scheduledAt: slotB,
        durationMin: 30,
        feeEgp: new Prisma.Decimal('250.00'),
      },
    });
    createdConsultationIds.push(apptA.id, apptB.id);

    const rescheduleResults = await Promise.allSettled([
      prisma.executeInTransaction((tx) =>
        tx.consultation.update({
          where: { id: apptA.id },
          data: {
            previousScheduledAt: slotA,
            scheduledAt: targetRescheduleSlot,
          },
        }),
      ),
      prisma.executeInTransaction((tx) =>
        tx.consultation.update({
          where: { id: apptB.id },
          data: {
            previousScheduledAt: slotB,
            scheduledAt: targetRescheduleSlot,
          },
        }),
      ),
    ]);

    const reschedWins = rescheduleResults.filter((r) => r.status === 'fulfilled');
    const reschedLosses = rescheduleResults.filter(
      (r): r is PromiseRejectedResult => r.status === 'rejected',
    );

    expect(reschedWins).toHaveLength(1);
    expect(reschedLosses).toHaveLength(1);
    expect(PrismaService.isUniqueConstraintViolation(reschedLosses[0].reason)).toBe(true);
  });

  it('7. normalizes non-UTC offset timestamps to exact UTC instants and supports non-destructive scan soft-deletion', async () => {
    const patient = await createSyntheticUser(UserRole.patient);
    const doctor = await createSyntheticUser(UserRole.doctor);

    // 16:30 Cairo time (+02:00) == 14:30:00.000Z UTC
    const cairoInput = new Date('2027-04-10T16:30:00+02:00');

    const scan = await prisma.nailScan.create({
      data: {
        patientId: patient.id,
        aiStatus: AiScanStatus.monitor,
        aiConfidence: new Prisma.Decimal('80.00'),
      },
    });
    createdScanIds.push(scan.id);

    const consultation = await prisma.consultation.create({
      data: {
        patientId: patient.id,
        doctorId: doctor.id,
        scanId: scan.id,
        type: ConsultationType.video,
        status: ConsultationStatus.scheduled,
        scheduledAt: cairoInput,
        durationMin: 30,
        feeEgp: new Prisma.Decimal('250.00'),
      },
    });
    createdConsultationIds.push(consultation.id);

    expect(consultation.scheduledAt.toISOString()).toBe('2027-04-10T14:30:00.000Z');

    // Soft-delete scan -> stamps UTC deletedAt while keeping consultation.scanId intact
    await prisma.softDeleteNailScan(scan.id);

    const softDeletedScan = await prisma.nailScan.findUniqueOrThrow({
      where: { id: scan.id },
    });
    expect(softDeletedScan.deletedAt).toBeInstanceOf(Date);

    const reloadedConsultation = await prisma.consultation.findUniqueOrThrow({
      where: { id: consultation.id },
    });
    expect(reloadedConsultation.scanId).toBe(scan.id);
  });
});
