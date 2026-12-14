import { randomUUID } from 'node:crypto';
import { Test, TestingModule } from '@nestjs/testing';
import {
  ConsultationStatus,
  ConsultationType,
  DevicePlatform,
  DoctorVerificationStatus,
  LocaleCode,
  NotificationCategory,
  NotificationDeliveryStatus,
  PaymentChannel,
  PaymentEntityType,
  PaymentStatus,
  PlanBillingInterval,
  Prisma,
  SubscriptionStatus,
  UserRole,
  UserStatus,
} from '@prisma/client';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { DeviceTokenService } from '../src/modules/notifications/device-token.service';
import { NotificationDeliveryService } from '../src/modules/notifications/notification-delivery.service';
import { NotificationQueueService } from '../src/modules/notifications/notification-queue.service';
import { NotificationReconciliationService } from '../src/modules/notifications/notification-reconciliation.service';

describe('Phase 14 — Notifications, Outbox Durability, Queue Recovery & Reminders (integration)', () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let queueService: NotificationQueueService;
  let deliveryService: NotificationDeliveryService;
  let reconciliationService: NotificationReconciliationService;
  let deviceTokens: DeviceTokenService;

  const createdUserIds: string[] = [];
  const createdPlanIds: string[] = [];
  const createdConsultationIds: string[] = [];
  const createdScanIds: string[] = [];
  const createdConversationIds: string[] = [];
  const createdPaymentIds: string[] = [];
  const createdSettlementIds: string[] = [];
  const createdEventKeys: string[] = [];

  const createSyntheticUser = async (
    role: UserRole,
    locale: LocaleCode = LocaleCode.en,
  ): Promise<{ id: string; email: string }> => {
    const email = `p14.int.${role}.${randomUUID().slice(0, 8)}@naillix.test`;
    const user = await prisma.user.create({
      data: {
        email,
        role,
        fullName: `Synthetic ${role}`,
        locale,
        status: UserStatus.active,
        emailVerifiedAt: new Date(),
        notificationPreference: { create: {} },
        ...(role === UserRole.doctor
          ? {
              doctorProfile: {
                create: {
                  specialty: 'Dermatology',
                  verificationStatus: DoctorVerificationStatus.verified,
                },
              },
            }
          : {}),
      },
      select: { id: true, email: true },
    });
    createdUserIds.push(user.id);
    return user;
  };

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    queueService = moduleRef.get(NotificationQueueService);
    deliveryService = moduleRef.get(NotificationDeliveryService);
    reconciliationService = moduleRef.get(NotificationReconciliationService);
    deviceTokens = moduleRef.get(DeviceTokenService);
  });

  afterAll(async () => {
    try {
      if (createdEventKeys.length > 0) {
        await prisma.processedDomainEvent.deleteMany({
          where: { eventKey: { in: createdEventKeys } },
        });
      }
      if (createdConversationIds.length > 0) {
        await prisma.conversation.deleteMany({
          where: { id: { in: createdConversationIds } },
        });
      }
      if (createdSettlementIds.length > 0) {
        await prisma.settlement.deleteMany({
          where: { id: { in: createdSettlementIds } },
        });
      }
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
      if (createdScanIds.length > 0) {
        await prisma.nailScan.deleteMany({
          where: { id: { in: createdScanIds } },
        });
      }
      if (createdUserIds.length > 0) {
        await prisma.subscription.deleteMany({
          where: { userId: { in: createdUserIds } },
        });
        await prisma.auditLog.deleteMany({
          where: {
            OR: [{ actorId: { in: createdUserIds } }, { targetId: { in: createdUserIds } }],
          },
        });
        await prisma.user.deleteMany({
          where: { id: { in: createdUserIds } },
        });
      }
      if (createdPlanIds.length > 0) {
        await prisma.plan.deleteMany({
          where: { id: { in: createdPlanIds } },
        });
      }
    } finally {
      if (moduleRef) {
        await moduleRef.close();
      }
    }
  });

  it('1. creates notifications strictly for committed transactions, prevents rolled-back false alerts, and deduplicates replay', async () => {
    const patient = await createSyntheticUser(UserRole.patient, LocaleCode.ar);

    // Rolled-back transaction MUST produce zero audit logs and zero notifications
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.auditLog.create({
          data: {
            actorId: patient.id,
            actorRole: UserRole.patient,
            action: 'auth.password_changed',
            targetType: 'user',
            targetId: patient.id,
          },
        });
        throw new Error('Simulated rollback');
      }),
    ).rejects.toThrow('Simulated rollback');

    const beforeCommit = await prisma.notification.count({ where: { userId: patient.id } });
    expect(beforeCommit).toBe(0);

    // Committed transaction creates exactly one Arabic localized notification
    const committedLog = await prisma.auditLog.create({
      data: {
        actorId: patient.id,
        actorRole: UserRole.patient,
        action: 'auth.password_changed',
        targetType: 'user',
        targetId: patient.id,
      },
    });
    createdEventKeys.push(`audit:${committedLog.id}`);

    await queueService.pollAndEnqueue(new Date(Date.now() - 60_000));
    // Re-running pollAndEnqueue MUST NOT create duplicates
    await queueService.pollAndEnqueue(new Date(Date.now() - 60_000));

    const notifs = await prisma.notification.findMany({ where: { userId: patient.id } });
    expect(notifs).toHaveLength(1);
    expect(notifs[0].locale).toBe(LocaleCode.ar);
    expect(notifs[0].category).toBe(NotificationCategory.security);
    expect(notifs[0].title).toContain('كلمة المرور');
  });

  it('2. deactivates invalid FCM tokens permanently, bounds retryable failures to dead_letter, and recovers undelivered notifications via reconciliation', async () => {
    const patient = await createSyntheticUser(UserRole.patient, LocaleCode.en);
    const actor = {
      id: patient.id,
      email: patient.email,
      fullName: 'Synthetic patient',
      role: UserRole.patient,
      status: UserStatus.active,
      locale: LocaleCode.en,
      timezone: 'Africa/Cairo',
      emailVerifiedAt: new Date(),
      sessionId: randomUUID(),
      jti: randomUUID(),
      tokenIssuedAtSec: Math.floor(Date.now() / 1000),
      tokenExpiresAtSec: Math.floor(Date.now() / 1000) + 900,
    };

    const invalidDevice = await deviceTokens.registerOrRotateDevice(
      actor,
      {
        token: `fcm-invalid-token-${randomUUID()}`,
        platform: DevicePlatform.android,
        deviceLabel: 'Invalid Device',
      },
      {},
    );
    const retryDevice = await deviceTokens.registerOrRotateDevice(
      actor,
      {
        token: `fcm-retry-token-${randomUUID()}`,
        platform: DevicePlatform.ios,
        deviceLabel: 'Flaky Device',
      },
      {},
    );
    const validDevice = await deviceTokens.registerOrRotateDevice(
      actor,
      {
        token: `fcm-valid-token-${randomUUID()}`,
        platform: DevicePlatform.android,
        deviceLabel: 'Healthy Device',
      },
      {},
    );

    const notif = await prisma.notification.create({
      data: {
        userId: patient.id,
        category: NotificationCategory.security,
        type: 'security.password_changed',
        templateKey: 'security.password_changed',
        dedupKey: `test-delivery-${randomUUID()}`,
        locale: LocaleCode.en,
        title: 'Password updated',
        body: 'Your password was updated.',
      },
    });

    // First delivery attempt
    const first = await deliveryService.deliverNotification(notif.id);
    expect(first.retryNeeded).toBe(true);

    // Invalid device token MUST be auto-deactivated immediately
    const invalidRow = await prisma.deviceRegistration.findUniqueOrThrow({
      where: { id: invalidDevice.id },
    });
    expect(invalidRow.isActive).toBe(false);
    expect(invalidRow.invalidatedReason).toBe('messaging/registration-token-not-registered');

    // Valid device delivery succeeded
    const validDelivery = await prisma.notificationDelivery.findUniqueOrThrow({
      where: { dedupKey: `${notif.id}:push:${validDevice.id}` },
    });
    expect(validDelivery.status).toBe(NotificationDeliveryStatus.sent);

    // Retryable device reaches bounded dead_letter after maxAttempts via reconciliation
    for (let i = 0; i < 6; i += 1) {
      await reconciliationService.reconcileAll(new Date(Date.now() - 60_000));
    }
    const retryDelivery = await prisma.notificationDelivery.findUniqueOrThrow({
      where: { dedupKey: `${notif.id}:push:${retryDevice.id}` },
    });
    expect(retryDelivery.status).toBe(NotificationDeliveryStatus.dead_letter);
    expect(retryDelivery.retryable).toBe(false);
  });

  it('3. keeps appointment reminders disabled by default, invalidates rescheduled/cancelled reminders, and covers cross-module business events', async () => {
    const patient = await createSyntheticUser(UserRole.patient, LocaleCode.en);
    const doctor = await createSyntheticUser(UserRole.doctor, LocaleCode.en);
    const admin = await createSyntheticUser(UserRole.admin, LocaleCode.en);

    // 3a. Appointment reminder policy disabled by default when APPOINTMENT_REMINDER_LEAD_MINUTES unset
    const scheduledAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const consultation = await prisma.consultation.create({
      data: {
        patientId: patient.id,
        doctorId: doctor.id,
        type: ConsultationType.video,
        status: ConsultationStatus.scheduled,
        scheduledAt,
        durationMin: 30,
        feeEgp: new Prisma.Decimal('250.00'),
        bookingVersion: 1,
      },
    });
    createdConsultationIds.push(consultation.id);

    const defaultSchedule = await queueService.scheduleAppointmentReminder(consultation.id);
    expect(defaultSchedule).toEqual({ scheduled: false, reason: 'reminder_policy_disabled' });

    // With explicit test lead time: schedules cleanly
    const testSchedule = await queueService.scheduleAppointmentReminder(consultation.id, 30);
    expect(testSchedule.scheduled).toBe(true);

    // Executing an obsolete reminder version (after reschedule) is skipped cleanly
    await prisma.consultation.update({
      where: { id: consultation.id },
      data: { bookingVersion: 2, scheduledAt: new Date(scheduledAt.getTime() + 3600_000) },
    });
    const obsoleteRes = await queueService.executeAppointmentReminder({
      consultationId: consultation.id,
      bookingVersion: 1,
      scheduledAtIso: scheduledAt.toISOString(),
    });
    expect(obsoleteRes).toEqual({
      delivered: false,
      reason: 'appointment_rescheduled_obsolete_job',
    });

    // Executing a reminder for a cancelled appointment is prevented
    await prisma.consultation.update({
      where: { id: consultation.id },
      data: { status: ConsultationStatus.canceled },
    });
    const cancelledRes = await queueService.executeAppointmentReminder({
      consultationId: consultation.id,
      bookingVersion: 2,
      scheduledAtIso: new Date(scheduledAt.getTime() + 3600_000).toISOString(),
    });
    expect(cancelledRes).toEqual({
      delivered: false,
      reason: 'appointment_no_longer_active',
    });
    await queueService.cancelAppointmentReminder(consultation.id);

    // 3b. Cross-module committed domain events: scan, chat, payment, subscription, settlement, bank change, admin alert
    const scan = await prisma.nailScan.create({
      data: {
        patientId: patient.id,
        processingState: 'completed',
      },
    });
    createdScanIds.push(scan.id);

    const conversation = await prisma.conversation.create({
      data: { patientId: patient.id, doctorId: doctor.id, lastSequence: 1 },
    });
    createdConversationIds.push(conversation.id);
    const msg = await prisma.message.create({
      data: {
        conversationId: conversation.id,
        senderId: doctor.id,
        sequence: 1,
        body: 'CONFIDENTIAL_PRIVATE_CHAT_BODY_DO_NOT_LEAK',
      },
    });
    await prisma.chatEvent.create({
      data: { messageId: msg.id, kind: 'created', recipientId: patient.id },
    });
    createdEventKeys.push(`chat:${msg.id}:created`);

    const payment = await prisma.payment.create({
      data: {
        referenceCode: `NLX-P14-${randomUUID().slice(0, 8)}`,
        userId: patient.id,
        entityType: PaymentEntityType.consultation,
        entityId: consultation.id,
        amountEgp: new Prisma.Decimal('250.00'),
        method: PaymentChannel.bank_card,
        status: PaymentStatus.successful,
      },
    });
    createdPaymentIds.push(payment.id);

    const plan = await prisma.plan.create({
      data: {
        code: `p14_plan_${randomUUID().slice(0, 6)}`,
        nameEn: 'P14 Plan',
        nameAr: 'باقة 14',
        targetRole: UserRole.patient,
        billingInterval: PlanBillingInterval.monthly,
        priceEgp: new Prisma.Decimal('199.00'),
      },
    });
    createdPlanIds.push(plan.id);
    const sub = await prisma.subscription.create({
      data: {
        userId: patient.id,
        planId: plan.id,
        planCode: plan.code,
        status: SubscriptionStatus.expired,
        currentPeriodStart: new Date(Date.now() - 31 * 86400_000),
        currentPeriodEnd: new Date(Date.now() - 60_000),
      },
    });

    const settlement = await prisma.settlement.create({
      data: {
        doctorId: doctor.id,
        periodStart: new Date(Date.now() - 7 * 86400_000),
        periodEnd: new Date(),
        scheduledPayoutDate: new Date(),
        totalEgp: new Prisma.Decimal('450.00'),
        status: 'paid',
      },
    });
    createdSettlementIds.push(settlement.id);

    const auditEvents = await Promise.all([
      prisma.auditLog.create({
        data: { action: 'scan.completed', targetType: 'nail_scan', targetId: scan.id },
      }),
      prisma.auditLog.create({
        data: {
          action: 'consultation.completed',
          targetType: 'consultation',
          targetId: consultation.id,
        },
      }),
      prisma.auditLog.create({
        data: { action: 'payment.confirmed', targetType: 'payment', targetId: payment.id },
      }),
      prisma.auditLog.create({
        data: { action: 'subscription.expired', targetType: 'subscription', targetId: sub.id },
      }),
      prisma.auditLog.create({
        data: { action: 'finance.paid', targetType: 'settlement', targetId: settlement.id },
      }),
      prisma.auditLog.create({
        data: {
          actorId: doctor.id,
          action: 'finance.bank_changed',
          targetType: 'settlement',
          targetId: doctor.id,
        },
      }),
      prisma.auditLog.create({
        data: {
          actorId: doctor.id,
          action: 'doctors.verification_submitted',
          targetType: 'doctor_verification',
          targetId: doctor.id,
        },
      }),
    ]);
    auditEvents.forEach((e) => createdEventKeys.push(`audit:${e.id}`));

    await reconciliationService.reconcileAll(new Date(Date.now() - 60_000));

    const patientNotifs = await prisma.notification.findMany({ where: { userId: patient.id } });
    const patientTypes = patientNotifs.map((n) => n.type);
    expect(patientTypes).toEqual(
      expect.arrayContaining([
        'scan.completed',
        'chat.message_received',
        'consultation.completed',
        'payment.confirmed',
        'subscription.expired',
      ]),
    );
    // Privacy invariant: private chat message body MUST NOT appear in notification content
    expect(JSON.stringify(patientNotifs)).not.toContain(
      'CONFIDENTIAL_PRIVATE_CHAT_BODY_DO_NOT_LEAK',
    );

    const doctorNotifs = await prisma.notification.findMany({ where: { userId: doctor.id } });
    const doctorTypes = doctorNotifs.map((n) => n.type);
    expect(doctorTypes).toEqual(
      expect.arrayContaining([
        'settlement.paid',
        'settlement.bank_changed',
        'verification.submitted',
      ]),
    );

    const adminNotifs = await prisma.notification.findMany({ where: { userId: admin.id } });
    expect(adminNotifs.map((n) => n.type)).toContain('admin.new_doctor_application');
  });
});
