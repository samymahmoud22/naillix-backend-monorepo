import { Injectable, Logger } from '@nestjs/common';
import { NotificationCategory, Prisma, UserRole, UserStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NotificationRoutingService } from './notification-routing.service';
import {
  NotificationTemplateService,
  type NotificationTemplateKey,
} from './notification-template.service';

export interface NotificationCreationIntent {
  recipientId: string;
  templateKey: NotificationTemplateKey;
  eventId?: string | null;
  dedupKey: string;
  resourceType?: string | null;
  resourceId?: string | null;
  emailAdminNote?: string | null;
}

const TRACKED_AUDIT_ACTIONS = [
  'auth.password_changed',
  'auth.password_reset_completed',
  'auth.refresh_token_reuse_detected',
  'auth.logout_all',
  'doctors.verification_submitted',
  'doctors.verification_resubmitted',
  'admin.doctor_verification_approved',
  'admin.doctor_verification_changes_requested',
  'admin.doctor_verification_rejected',
  'scan.submit',
  'scan.completed',
  'scan.failed',
  'scan.reviewed',
  'scan.retake_requested',
  'appointment.created',
  'appointment.confirmed',
  'appointment.rescheduled',
  'appointment.cancelled',
  'consultation.scheduled',
  'consultation.declined',
  'consultation.ready',
  'consultation.started',
  'consultation.completed',
  'consultation.notes_available',
  'consultation.rating_requested',
  'payment.confirmed',
  'payment.failed',
  'payment.reconciliation_required',
  'payment.refund_requested',
  'payment.refunded',
  'invoice.created',
  'subscription.activated',
  'subscription.renewed',
  'subscription.canceled',
  'subscription.expired',
  'subscription.expiring',
  'subscription.renewal_failed',
  'finance.earning',
  'finance.prepared',
  'finance.approved',
  'finance.paid',
  'finance.failed',
  'finance.review_required',
  'finance.bank_changed',
] as const;

export interface EventProcessingCallbacks {
  enqueueDelivery: (notificationId: string) => Promise<void>;
  onAppointmentScheduled?: (consultationId: string) => Promise<void>;
  onAppointmentCancelled?: (consultationId: string) => Promise<void>;
}

@Injectable()
export class NotificationEventConsumerService {
  private readonly logger = new Logger(NotificationEventConsumerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly templates: NotificationTemplateService,
    private readonly routing: NotificationRoutingService,
  ) {}

  /**
   * Consumes uncommitted/unprocessed durable domain events from `audit_logs` and `chat_events`.
   * Strictly idempotent via `processed_domain_events` PK and `notifications(user_id, dedup_key)` unique index.
   */
  async processPendingEvents(
    callbacks: EventProcessingCallbacks,
    since?: Date,
    limit = 100,
  ): Promise<{ processedEvents: number; createdNotifications: number }> {
    let processedEvents = 0;
    let createdNotifications = 0;

    // 1. Committed AuditLog domain events (excluding already-processed events via NOT EXISTS to prevent starvation)
    const windowStart = since ?? new Date(Date.now() - 24 * 60 * 60 * 1000);
    const trackedActions: string[] = [...TRACKED_AUDIT_ACTIONS];
    const pendingAuditRows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      SELECT a.id
      FROM audit_logs a
      WHERE a.action = ANY(${trackedActions}::text[])
        AND a.created_at >= ${windowStart}
        AND NOT EXISTS (
          SELECT 1
          FROM processed_domain_events p
          WHERE p.event_key = 'audit:' || a.id::text
        )
      ORDER BY a.created_at ASC
      LIMIT ${limit}
    `;

    if (pendingAuditRows.length > 0) {
      const auditLogs = await this.prisma.auditLog.findMany({
        where: { id: { in: pendingAuditRows.map((r) => r.id) } },
        orderBy: { createdAt: 'asc' },
      });

      for (const log of auditLogs) {
        const eventKey = `audit:${log.id}`;
        const intents = await this.resolveAuditEventIntents(log);
        const createdIds = await this.persistIntents(intents);
        createdNotifications += createdIds.length;

        await this.markEventProcessed(eventKey, 'audit_log', log.action);
        processedEvents += 1;

        for (const id of createdIds) {
          await callbacks.enqueueDelivery(id);
        }

        if (log.targetId) {
          if (
            log.action === 'appointment.confirmed' ||
            log.action === 'appointment.rescheduled' ||
            log.action === 'consultation.scheduled'
          ) {
            await callbacks.onAppointmentScheduled?.(log.targetId);
          } else if (
            log.action === 'appointment.cancelled' ||
            log.action === 'consultation.declined'
          ) {
            await callbacks.onAppointmentCancelled?.(log.targetId);
          }
        }
      }
    }

    // 2. Committed ChatEvent message creations (excluding already-processed events via NOT EXISTS)
    const pendingChatEvents = await this.prisma.$queryRaw<
      Array<{
        messageId: string;
        kind: string;
        recipientId: string;
        conversationId: string;
      }>
    >`
      SELECT
        c.message_id AS "messageId",
        c.kind AS "kind",
        c.recipient_id AS "recipientId",
        m.conversation_id AS "conversationId"
      FROM chat_events c
      INNER JOIN messages m ON m.id = c.message_id
      WHERE c.kind = 'created'
        AND c.created_at >= ${windowStart}
        AND NOT EXISTS (
          SELECT 1
          FROM processed_domain_events p
          WHERE p.event_key = 'chat:' || c.message_id::text || ':' || c.kind
        )
      ORDER BY c.created_at ASC
      LIMIT ${limit}
    `;

    for (const evt of pendingChatEvents) {
      const eventKey = `chat:${evt.messageId}:${evt.kind}`;

      const createdIds = await this.persistIntents([
        {
          recipientId: evt.recipientId,
          templateKey: 'chat.message_received',
          eventId: evt.messageId,
          dedupKey: `${eventKey}:${evt.recipientId}`,
          resourceType: 'conversation',
          resourceId: evt.conversationId,
        },
      ]);
      createdNotifications += createdIds.length;

      await this.markEventProcessed(eventKey, 'chat_event', 'chat.message_received');
      processedEvents += 1;

      for (const id of createdIds) {
        await callbacks.enqueueDelivery(id);
      }
    }

    return { processedEvents, createdNotifications };
  }

  async createNotificationFromIntent(intent: NotificationCreationIntent): Promise<string | null> {
    const ids = await this.persistIntents([intent]);
    return ids[0] ?? null;
  }

  private async persistIntents(intents: NotificationCreationIntent[]): Promise<string[]> {
    const createdIds: string[] = [];

    for (const intent of intents) {
      const recipient = await this.prisma.user.findUnique({
        where: { id: intent.recipientId },
        select: {
          id: true,
          role: true,
          status: true,
          deletedAt: true,
          locale: true,
          notificationPreference: true,
        },
      });

      if (!recipient || recipient.deletedAt !== null || recipient.status === UserStatus.deleted) {
        continue;
      }

      const rendered = this.templates.render(
        intent.templateKey,
        recipient.locale,
        {},
        intent.resourceId,
      );

      const pref = recipient.notificationPreference;
      const rawAdmin =
        pref?.adminAlerts &&
        typeof pref.adminAlerts === 'object' &&
        !Array.isArray(pref.adminAlerts)
          ? (pref.adminAlerts as Record<string, unknown>)
          : {};
      const adminAlerts: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(rawAdmin)) {
        if (typeof v === 'boolean') adminAlerts[k] = v;
      }

      const route = this.routing.evaluate({
        recipientRole: recipient.role,
        recipientStatus: recipient.status,
        recipientDeleted: recipient.deletedAt !== null,
        templateKey: intent.templateKey,
        category: rendered.category,
        preferences: {
          appointmentReminders: pref?.appointmentReminders ?? true,
          doctorReplies: pref?.doctorReplies ?? true,
          scanResults: pref?.scanResults ?? true,
          planReminders: pref?.planReminders ?? true,
          consultationRequests: pref?.consultationRequests ?? true,
          patientMessages: pref?.patientMessages ?? true,
          settlementUpdates: pref?.settlementUpdates ?? true,
          emailEnabled: pref?.emailEnabled ?? true,
          pushEnabled: pref?.pushEnabled ?? true,
          inAppEnabled: pref?.inAppEnabled ?? true,
          adminAlerts,
        },
        hasActiveDevices: true, // Checked again per-device in delivery worker
        hasEmailCopy: Boolean(rendered.emailSubject),
      });

      if (!route.allowed) {
        continue;
      }

      try {
        const created = await this.prisma.notification.create({
          data: {
            userId: recipient.id,
            category: rendered.category,
            type: intent.templateKey,
            eventId: intent.eventId ?? null,
            dedupKey: intent.dedupKey,
            locale: rendered.locale,
            templateKey: rendered.templateKey,
            title: rendered.title,
            body: rendered.body,
            resourceType: intent.resourceType ?? null,
            resourceId: intent.resourceId ?? null,
            deepLink: rendered.deepLink,
            metadata: {
              category: rendered.category,
              ...(intent.resourceType ? { resourceType: intent.resourceType } : {}),
              ...(intent.resourceId ? { resourceId: intent.resourceId } : {}),
              ...(intent.emailAdminNote ? { emailAdminNote: intent.emailAdminNote } : {}),
            } satisfies Prisma.InputJsonObject,
          },
          select: { id: true },
        });
        createdIds.push(created.id);
      } catch (error: unknown) {
        // Unique (userId, dedupKey) prevents duplicate notifications safely
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          continue;
        }
        this.logger.warn(
          `Failed to persist notification for event ${intent.dedupKey}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    return createdIds;
  }

  private async resolveAuditEventIntents(log: {
    id: string;
    actorId: string | null;
    action: string;
    targetType: string;
    targetId: string | null;
    metadata: Prisma.JsonValue;
  }): Promise<NotificationCreationIntent[]> {
    const intents: NotificationCreationIntent[] = [];
    const baseKey = `audit:${log.id}`;
    const add = (
      recipientId: string | null | undefined,
      templateKey: NotificationTemplateKey,
      resourceType?: string,
      resourceId?: string | null,
    ): void => {
      if (!recipientId) return;
      intents.push({
        recipientId,
        templateKey,
        eventId: log.id,
        dedupKey: `${baseKey}:${templateKey}:${recipientId}`,
        resourceType: resourceType ?? null,
        resourceId: resourceId ?? null,
      });
    };

    // 1. Auth & Security
    if (log.action === 'auth.password_changed') {
      add(
        log.targetId ?? log.actorId,
        'security.password_changed',
        'user',
        log.targetId ?? log.actorId,
      );
      return intents;
    }
    if (log.action === 'auth.password_reset_completed') {
      add(
        log.targetId ?? log.actorId,
        'security.password_reset_completed',
        'user',
        log.targetId ?? log.actorId,
      );
      return intents;
    }
    if (log.action === 'auth.refresh_token_reuse_detected') {
      add(
        log.targetId ?? log.actorId,
        'security.refresh_token_reuse',
        'user',
        log.targetId ?? log.actorId,
      );
      return intents;
    }
    if (log.action === 'auth.logout_all') {
      add(log.targetId ?? log.actorId, 'security.logout_all', 'user', log.targetId ?? log.actorId);
      return intents;
    }

    // 2. Doctor Verification
    if (
      log.action === 'doctors.verification_submitted' ||
      log.action === 'doctors.verification_resubmitted'
    ) {
      const doctorId = log.targetId ?? log.actorId;
      add(
        doctorId,
        log.action === 'doctors.verification_submitted'
          ? 'verification.submitted'
          : 'verification.resubmitted',
        'doctor_verification',
        doctorId,
      );
      const admins = await this.getActiveAdminIds();
      for (const adminId of admins) {
        add(adminId, 'admin.new_doctor_application', 'doctor_verification', doctorId);
      }
      return intents;
    }
    if (log.action === 'admin.doctor_verification_approved') {
      add(log.targetId, 'verification.approved', 'doctor_verification', log.targetId);
      return intents;
    }
    if (log.action === 'admin.doctor_verification_changes_requested') {
      const reason =
        log.metadata && typeof log.metadata === 'object' && !Array.isArray(log.metadata)
          ? (log.metadata as Record<string, unknown>).reason
          : undefined;
      intents.push({
        recipientId: log.targetId ?? '',
        templateKey: 'verification.changes_requested',
        eventId: log.id,
        dedupKey: `${baseKey}:verification.changes_requested:${log.targetId ?? ''}`,
        resourceType: 'doctor_verification',
        resourceId: log.targetId,
        emailAdminNote: typeof reason === 'string' ? reason.slice(0, 500) : null,
      });
      return intents.filter((i) => i.recipientId.length > 0);
    }
    if (log.action === 'admin.doctor_verification_rejected') {
      const reason =
        log.metadata && typeof log.metadata === 'object' && !Array.isArray(log.metadata)
          ? (log.metadata as Record<string, unknown>).reason
          : undefined;
      intents.push({
        recipientId: log.targetId ?? '',
        templateKey: 'verification.rejected',
        eventId: log.id,
        dedupKey: `${baseKey}:verification.rejected:${log.targetId ?? ''}`,
        resourceType: 'doctor_verification',
        resourceId: log.targetId,
        emailAdminNote: typeof reason === 'string' ? reason.slice(0, 500) : null,
      });
      return intents.filter((i) => i.recipientId.length > 0);
    }

    // 3. AI Scans
    if (
      log.action === 'scan.submit' ||
      log.action === 'scan.completed' ||
      log.action === 'scan.failed' ||
      log.action === 'scan.reviewed' ||
      log.action === 'scan.retake_requested'
    ) {
      if (log.targetId) {
        const scan = await this.prisma.nailScan.findUnique({
          where: { id: log.targetId },
          select: { patientId: true },
        });
        const tpl: NotificationTemplateKey =
          log.action === 'scan.submit'
            ? 'scan.submitted'
            : log.action === 'scan.completed'
              ? 'scan.completed'
              : log.action === 'scan.reviewed'
                ? 'scan.reviewed'
                : log.action === 'scan.retake_requested'
                  ? 'scan.retake_requested'
                  : 'scan.failed';
        add(scan?.patientId, tpl, 'ai_scan', log.targetId);
      }
      return intents;
    }

    // 4. Appointments & Consultations
    if (log.action.startsWith('appointment.') || log.action.startsWith('consultation.')) {
      if (log.targetId) {
        const consultation = await this.prisma.consultation.findUnique({
          where: { id: log.targetId },
          select: { patientId: true, doctorId: true },
        });
        if (!consultation) return intents;

        const bothMap: Partial<Record<string, NotificationTemplateKey>> = {
          'appointment.created': 'appointment.created',
          'appointment.confirmed': 'appointment.confirmed',
          'appointment.rescheduled': 'appointment.rescheduled',
          'appointment.cancelled': 'appointment.cancelled',
          'consultation.ready': 'consultation.ready',
          'consultation.started': 'consultation.started',
          'consultation.completed': 'consultation.completed',
        };
        const patientOnlyMap: Partial<Record<string, NotificationTemplateKey>> = {
          'consultation.scheduled': 'consultation.accepted',
          'consultation.declined': 'consultation.declined',
          'consultation.notes_available': 'consultation.notes_available',
          'consultation.rating_requested': 'consultation.rating_requested',
        };

        const bothTpl = bothMap[log.action];
        if (bothTpl) {
          const resType = log.action.startsWith('appointment.') ? 'appointment' : 'consultation';
          add(consultation.patientId, bothTpl, resType, log.targetId);
          add(consultation.doctorId, bothTpl, resType, log.targetId);
        } else {
          const pTpl = patientOnlyMap[log.action];
          if (pTpl) {
            add(consultation.patientId, pTpl, 'consultation', log.targetId);
          }
        }
      }
      return intents;
    }

    // 5. Payments & Refunds
    if (log.action.startsWith('payment.') || log.action === 'invoice.created') {
      if (log.targetId) {
        const payment = await this.prisma.payment.findUnique({
          where: { id: log.targetId },
          select: { userId: true },
        });
        if (log.action === 'payment.confirmed') {
          add(payment?.userId, 'payment.confirmed', 'payment', log.targetId);
        } else if (log.action === 'payment.failed') {
          add(payment?.userId, 'payment.failed', 'payment', log.targetId);
        } else if (log.action === 'payment.reconciliation_required') {
          add(payment?.userId, 'payment.reconciliation_required', 'payment', log.targetId);
          for (const adminId of await this.getActiveAdminIds()) {
            add(adminId, 'admin.payment_reconciliation_required', 'payment', log.targetId);
          }
        } else if (log.action === 'payment.refund_requested') {
          add(payment?.userId, 'payment.refund_requested', 'payment', log.targetId);
          for (const adminId of await this.getActiveAdminIds()) {
            add(adminId, 'admin.refund_requested', 'payment', log.targetId);
          }
        } else if (log.action === 'payment.refunded') {
          add(payment?.userId, 'payment.refund_completed', 'payment', log.targetId);
        } else if (log.action === 'invoice.created') {
          add(payment?.userId, 'payment.receipt_available', 'payment', log.targetId);
        }
      }
      return intents;
    }

    // 6. Subscriptions
    if (log.action.startsWith('subscription.')) {
      if (log.targetId) {
        const sub = await this.prisma.subscription.findUnique({
          where: { id: log.targetId },
          select: { userId: true },
        });
        const subMap: Partial<Record<string, NotificationTemplateKey>> = {
          'subscription.activated': 'subscription.activated',
          'subscription.renewed': 'subscription.renewed',
          'subscription.canceled': 'subscription.canceled',
          'subscription.expired': 'subscription.expired',
          'subscription.expiring': 'subscription.expiring',
          'subscription.renewal_failed': 'subscription.renewal_failed',
        };
        const tpl = subMap[log.action];
        if (tpl) {
          add(sub?.userId, tpl, 'subscription', log.targetId);
        }
      }
      return intents;
    }

    // 7. Doctor Settlements & Bank
    if (log.action.startsWith('finance.')) {
      if (log.action === 'finance.bank_changed') {
        add(log.targetId ?? log.actorId, 'settlement.bank_changed', 'settlement', log.targetId);
        return intents;
      }
      if (log.action === 'finance.earning' && log.targetId) {
        const entry = await this.prisma.financeEntry.findFirst({
          where: {
            OR: [{ paymentId: log.targetId }, { settlementId: log.targetId }],
            kind: 'earning',
          },
          select: { doctorId: true, settlementId: true },
        });
        add(
          entry?.doctorId,
          'settlement.earning_recorded',
          'settlement',
          entry?.settlementId ?? log.targetId,
        );
        return intents;
      }
      if (
        (log.action === 'finance.prepared' ||
          log.action === 'finance.approved' ||
          log.action === 'finance.paid' ||
          log.action === 'finance.failed') &&
        log.targetId
      ) {
        const settlement = await this.prisma.settlement.findUnique({
          where: { id: log.targetId },
          select: { doctorId: true },
        });
        const sMap: Record<string, NotificationTemplateKey> = {
          'finance.prepared': 'settlement.prepared',
          'finance.approved': 'settlement.approved',
          'finance.paid': 'settlement.paid',
          'finance.failed': 'settlement.failed',
        };
        add(settlement?.doctorId, sMap[log.action], 'settlement', log.targetId);
        return intents;
      }
      if (log.action === 'finance.review_required') {
        for (const adminId of await this.getActiveAdminIds()) {
          add(adminId, 'admin.settlement_review_required', 'settlement', log.targetId);
        }
        if (log.targetId) {
          const settlement = await this.prisma.settlement.findUnique({
            where: { id: log.targetId },
            select: { doctorId: true },
          });
          if (settlement) {
            add(settlement.doctorId, 'settlement.review_required', 'settlement', log.targetId);
          }
        }
      }
    }

    return intents;
  }

  private async getActiveAdminIds(): Promise<string[]> {
    const admins = await this.prisma.user.findMany({
      where: {
        role: UserRole.admin,
        status: UserStatus.active,
        deletedAt: null,
      },
      select: { id: true },
      take: 25,
    });
    return admins.map((a) => a.id);
  }

  private async markEventProcessed(
    eventKey: string,
    source: string,
    action: string,
  ): Promise<void> {
    await this.prisma.processedDomainEvent
      .create({
        data: {
          eventKey,
          source,
          action,
          status: 'processed',
        },
      })
      .catch(() => undefined);
  }
}

export const NOTIFICATION_CATEGORY_LIST = Object.values(NotificationCategory);
