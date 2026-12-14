import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  NotificationCategory,
  NotificationChannel,
  NotificationDeliveryStatus,
  Prisma,
} from '@prisma/client';
import type { EnvConfig } from '../../common/config/env.validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ChatTransport } from '../chat/chat-transport';
import { DeviceTokenService } from './device-token.service';
import {
  EMAIL_NOTIFICATION_PROVIDER_PORT,
  PUSH_NOTIFICATION_PROVIDER_PORT,
  REALTIME_NOTIFICATION_PROVIDER_PORT,
  type EmailNotificationProviderPort,
  type PushNotificationProviderPort,
  type RealtimeNotificationProviderPort,
} from './notification-providers.ports';
import {
  NotificationRoutingService,
  type NotificationPreferenceSnapshot,
} from './notification-routing.service';
import {
  NotificationTemplateService,
  type NotificationTemplateKey,
} from './notification-template.service';

export class RetryableNotificationDeliveryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RetryableNotificationDeliveryError';
  }
}

@Injectable()
export class NotificationDeliveryService {
  private readonly logger = new Logger(NotificationDeliveryService.name);
  private readonly maxAttempts: number;
  private readonly suppressChatPushOnline: boolean;

  constructor(
    private readonly prisma: PrismaService,
    configService: ConfigService<EnvConfig, true>,
    private readonly deviceTokens: DeviceTokenService,
    private readonly routing: NotificationRoutingService,
    private readonly templates: NotificationTemplateService,
    private readonly chatTransport: ChatTransport,
    @Inject(PUSH_NOTIFICATION_PROVIDER_PORT)
    private readonly pushProvider: PushNotificationProviderPort,
    @Inject(EMAIL_NOTIFICATION_PROVIDER_PORT)
    private readonly emailProvider: EmailNotificationProviderPort,
    @Inject(REALTIME_NOTIFICATION_PROVIDER_PORT)
    private readonly realtimeProvider: RealtimeNotificationProviderPort,
  ) {
    this.maxAttempts = configService.get('NOTIFICATION_MAX_ATTEMPTS', { infer: true });
    this.suppressChatPushOnline = configService.get('CHAT_SUPPRESS_PUSH_WHEN_ONLINE', {
      infer: true,
    });
  }

  async deliverNotification(notificationId: string): Promise<{ retryNeeded: boolean }> {
    const notification = await this.prisma.notification.findUnique({
      where: { id: notificationId },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            role: true,
            status: true,
            deletedAt: true,
            locale: true,
            notificationPreference: true,
          },
        },
      },
    });

    if (!notification || !notification.user) {
      return { retryNeeded: false };
    }

    const user = notification.user;
    const pref = this.toPreferenceSnapshot(user.notificationPreference);
    const activeDevices = await this.deviceTokens.getActivePushTargets(user.id);

    const templateKey = (notification.templateKey ?? notification.type) as NotificationTemplateKey;
    const rendered = this.tryRenderTemplate(templateKey, user.locale, notification.resourceId);

    let suppressPushForActivePresence = false;
    if (
      this.suppressChatPushOnline &&
      notification.category === NotificationCategory.chat &&
      activeDevices.length > 0
    ) {
      try {
        const presence = await this.chatTransport.presence(user.id);
        suppressPushForActivePresence = presence.online;
      } catch {
        suppressPushForActivePresence = false;
      }
    }

    const decision = this.routing.evaluate({
      recipientRole: user.role,
      recipientStatus: user.status,
      recipientDeleted: user.deletedAt !== null,
      templateKey,
      category: notification.category,
      preferences: pref,
      hasActiveDevices: activeDevices.length > 0,
      hasEmailCopy: Boolean(rendered?.emailSubject && rendered?.emailBody),
      suppressPushForActivePresence,
    });

    if (!decision.allowed) {
      return { retryNeeded: false };
    }

    let retryNeeded = false;

    // 1. Realtime WebSocket push (non-blocking, PostgreSQL remains source of truth)
    if (decision.channels.includes(NotificationChannel.realtime)) {
      const rtKey = `${notification.id}:realtime:none`;
      const existingRt = await this.prisma.notificationDelivery.findUnique({
        where: { dedupKey: rtKey },
        select: { status: true },
      });
      if (!existingRt || existingRt.status === NotificationDeliveryStatus.pending) {
        const unreadCount = await this.prisma.notification.count({
          where: { userId: user.id, isRead: false },
        });
        await this.realtimeProvider.emitNotificationCreated(
          user.id,
          {
            id: notification.id,
            category: notification.category,
            type: notification.type,
            title: notification.title,
            body: notification.body,
            resourceType: notification.resourceType,
            resourceId: notification.resourceId,
            deepLink: notification.deepLink,
            isRead: notification.isRead,
            readAt: notification.readAt ? notification.readAt.toISOString() : null,
            createdAt: notification.createdAt.toISOString(),
          },
          unreadCount,
        );
        await this.upsertDeliveryRecord({
          notificationId: notification.id,
          channel: NotificationChannel.realtime,
          dedupKey: rtKey,
          status: NotificationDeliveryStatus.delivered,
          retryable: false,
          deliveredAt: new Date(),
        });
      }
    }

    // 2. Push notifications via FCM (or deterministic local test provider)
    if (decision.channels.includes(NotificationChannel.push) && activeDevices.length > 0) {
      const devicesToSend = [];
      for (const device of activeDevices) {
        const pushKey = `${notification.id}:push:${device.deviceId}`;
        const existing = await this.prisma.notificationDelivery.findUnique({
          where: { dedupKey: pushKey },
          select: { status: true, attempts: true },
        });
        if (
          existing &&
          (existing.status === NotificationDeliveryStatus.sent ||
            existing.status === NotificationDeliveryStatus.delivered ||
            existing.status === NotificationDeliveryStatus.dead_letter ||
            existing.attempts >= this.maxAttempts)
        ) {
          continue;
        }
        devicesToSend.push(device);
      }

      if (devicesToSend.length > 0) {
        const batchResult = await this.pushProvider.sendBatch({
          notificationId: notification.id,
          title: notification.title,
          body: notification.body,
          category: notification.category,
          type: notification.type,
          deepLink: notification.deepLink,
          resourceType: notification.resourceType,
          resourceId: notification.resourceId,
          devices: devicesToSend,
        });

        for (const outcome of batchResult.outcomes) {
          const pushKey = `${notification.id}:push:${outcome.deviceId}`;
          if (outcome.providerAccepted) {
            await this.upsertDeliveryRecord({
              notificationId: notification.id,
              channel: NotificationChannel.push,
              deviceId: outcome.deviceId,
              dedupKey: pushKey,
              status: NotificationDeliveryStatus.sent,
              providerMessageId: outcome.providerMessageId,
              retryable: false,
              deliveredAt: new Date(),
            });
          } else if (outcome.invalidToken) {
            await this.deviceTokens.invalidateDeviceToken(
              outcome.deviceId,
              outcome.errorCode ?? 'invalid_token',
            );
            await this.upsertDeliveryRecord({
              notificationId: notification.id,
              channel: NotificationChannel.push,
              deviceId: outcome.deviceId,
              dedupKey: pushKey,
              status: NotificationDeliveryStatus.dead_letter,
              errorCode: outcome.errorCode,
              errorMessage: outcome.errorMessage,
              retryable: false,
            });
          } else {
            const currentAttempts = await this.incrementFailedDelivery({
              notificationId: notification.id,
              channel: NotificationChannel.push,
              deviceId: outcome.deviceId,
              dedupKey: pushKey,
              errorCode: outcome.errorCode,
              errorMessage: outcome.errorMessage,
              retryable: outcome.retryable,
            });
            if (outcome.retryable && currentAttempts < this.maxAttempts) {
              retryNeeded = true;
            }
          }
        }
      }
    }

    // 3. Transactional Email via MailModule (Mailpit locally)
    if (
      decision.channels.includes(NotificationChannel.email) &&
      rendered?.emailSubject &&
      rendered?.emailBody
    ) {
      const emailKey = `${notification.id}:email:none`;
      const existingEmail = await this.prisma.notificationDelivery.findUnique({
        where: { dedupKey: emailKey },
        select: { status: true, attempts: true },
      });

      const shouldSendEmail =
        !existingEmail ||
        (existingEmail.status !== NotificationDeliveryStatus.sent &&
          existingEmail.status !== NotificationDeliveryStatus.delivered &&
          existingEmail.status !== NotificationDeliveryStatus.dead_letter &&
          existingEmail.attempts < this.maxAttempts);

      if (shouldSendEmail) {
        const metaObj =
          notification.metadata &&
          typeof notification.metadata === 'object' &&
          !Array.isArray(notification.metadata)
            ? (notification.metadata as Record<string, unknown>)
            : {};
        const adminNote =
          typeof metaObj.emailAdminNote === 'string' && metaObj.emailAdminNote.trim().length > 0
            ? `\n\nReview notes: ${metaObj.emailAdminNote.trim()}`
            : '';

        const emailResult = await this.emailProvider.sendEmail({
          toEmail: user.email,
          subject: rendered.emailSubject,
          textBody: `${rendered.emailBody}${adminNote}`,
          templateKey,
        });

        if (emailResult.accepted) {
          await this.upsertDeliveryRecord({
            notificationId: notification.id,
            channel: NotificationChannel.email,
            dedupKey: emailKey,
            status: NotificationDeliveryStatus.sent,
            providerMessageId: emailResult.providerMessageId,
            retryable: false,
            deliveredAt: new Date(),
          });
        } else {
          const currentAttempts = await this.incrementFailedDelivery({
            notificationId: notification.id,
            channel: NotificationChannel.email,
            dedupKey: emailKey,
            errorCode: emailResult.errorCode,
            errorMessage: emailResult.errorMessage,
            retryable: emailResult.retryable,
          });
          if (emailResult.retryable && currentAttempts < this.maxAttempts) {
            retryNeeded = true;
          }
        }
      }
    }

    return { retryNeeded };
  }

  private async upsertDeliveryRecord(params: {
    notificationId: string;
    channel: NotificationChannel;
    deviceId?: string;
    dedupKey: string;
    status: NotificationDeliveryStatus;
    providerMessageId?: string;
    errorCode?: string;
    errorMessage?: string;
    retryable: boolean;
    deliveredAt?: Date;
  }): Promise<void> {
    const now = new Date();
    await this.prisma.notificationDelivery.upsert({
      where: { dedupKey: params.dedupKey },
      create: {
        notificationId: params.notificationId,
        channel: params.channel,
        deviceId: params.deviceId ?? null,
        dedupKey: params.dedupKey,
        status: params.status,
        attempts: 1,
        providerMessageId: params.providerMessageId ?? null,
        errorCode: params.errorCode?.slice(0, 80) ?? null,
        errorMessage: params.errorMessage?.slice(0, 240) ?? null,
        retryable: params.retryable,
        lastAttemptAt: now,
        deliveredAt: params.deliveredAt ?? null,
      },
      update: {
        status: params.status,
        attempts: { increment: 1 },
        providerMessageId: params.providerMessageId ?? null,
        errorCode: params.errorCode?.slice(0, 80) ?? null,
        errorMessage: params.errorMessage?.slice(0, 240) ?? null,
        retryable: params.retryable,
        lastAttemptAt: now,
        deliveredAt: params.deliveredAt ?? null,
      },
    });
  }

  private async incrementFailedDelivery(params: {
    notificationId: string;
    channel: NotificationChannel;
    deviceId?: string;
    dedupKey: string;
    errorCode?: string;
    errorMessage?: string;
    retryable: boolean;
  }): Promise<number> {
    const existing = await this.prisma.notificationDelivery.findUnique({
      where: { dedupKey: params.dedupKey },
      select: { attempts: true },
    });
    const nextAttempts = (existing?.attempts ?? 0) + 1;
    const isDeadLetter = !params.retryable || nextAttempts >= this.maxAttempts;

    await this.upsertDeliveryRecord({
      notificationId: params.notificationId,
      channel: params.channel,
      deviceId: params.deviceId,
      dedupKey: params.dedupKey,
      status: isDeadLetter
        ? NotificationDeliveryStatus.dead_letter
        : NotificationDeliveryStatus.failed,
      errorCode: params.errorCode,
      errorMessage: params.errorMessage,
      retryable: !isDeadLetter,
    });

    if (isDeadLetter) {
      this.logger.warn(
        `Notification delivery entered dead_letter [channel=${params.channel}, code=${params.errorCode ?? 'unknown'}]`,
      );
    }

    return nextAttempts;
  }

  private toPreferenceSnapshot(
    pref: {
      appointmentReminders: boolean;
      doctorReplies: boolean;
      scanResults: boolean;
      planReminders: boolean;
      consultationRequests: boolean;
      patientMessages: boolean;
      settlementUpdates: boolean;
      emailEnabled: boolean;
      pushEnabled: boolean;
      inAppEnabled: boolean;
      adminAlerts: Prisma.JsonValue;
    } | null,
  ): NotificationPreferenceSnapshot {
    const rawAdmin =
      pref?.adminAlerts && typeof pref.adminAlerts === 'object' && !Array.isArray(pref.adminAlerts)
        ? (pref.adminAlerts as Record<string, unknown>)
        : {};
    const adminAlerts: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(rawAdmin)) {
      if (typeof v === 'boolean') adminAlerts[k] = v;
    }

    return {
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
    };
  }

  private tryRenderTemplate(
    templateKey: NotificationTemplateKey,
    locale: string,
    resourceId: string | null,
  ): ReturnType<NotificationTemplateService['render']> | null {
    try {
      return this.templates.render(templateKey, locale, {}, resourceId);
    } catch {
      return null;
    }
  }
}
