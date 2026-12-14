import {
  BeforeApplicationShutdown,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ConsultationStatus } from '@prisma/client';
import { Queue, Worker } from 'bullmq';
import type { EnvConfig } from '../../common/config/env.validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  NotificationDeliveryService,
  RetryableNotificationDeliveryError,
} from './notification-delivery.service';
import { NotificationEventConsumerService } from './notification-event-consumer.service';

const DISPATCH_QUEUE_NAME = 'notifications-dispatch';
const REMINDER_QUEUE_NAME = 'notifications-reminders';

export interface ReminderJobData {
  consultationId: string;
  bookingVersion: number;
  scheduledAtIso: string;
}

@Injectable()
export class NotificationQueueService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(NotificationQueueService.name);
  private dispatchQueue?: Queue;
  private dispatchWorker?: Worker;
  private reminderQueue?: Queue;
  private reminderWorker?: Worker;
  private pollTimer?: NodeJS.Timeout;

  constructor(
    private readonly configService: ConfigService<EnvConfig, true>,
    private readonly prisma: PrismaService,
    private readonly eventConsumer: NotificationEventConsumerService,
    private readonly deliveryService: NotificationDeliveryService,
  ) {}

  onApplicationBootstrap(): void {
    const isTest =
      this.configService.get('NODE_ENV', { infer: true }) === 'test' ||
      Boolean(process.env.JEST_WORKER_ID);
    const redisUrl = this.configService.get(isTest ? 'TEST_REDIS_URL' : 'REDIS_URL', {
      infer: true,
    });
    if (!redisUrl) {
      this.logger.warn('Redis URL not configured; notification queues disabled');
      return;
    }

    if (isTest) {
      const testDb = this.configService.get('TEST_DATABASE_URL', { infer: true });
      const devDb = this.configService.get('DATABASE_URL', { infer: true });
      const devRedis = this.configService.get('REDIS_URL', { infer: true });
      if (
        !testDb ||
        (devDb && new URL(testDb).pathname === new URL(devDb).pathname) ||
        (devRedis && new URL(redisUrl).pathname === new URL(devRedis).pathname)
      ) {
        throw new Error('Notification tests require isolated TEST_DATABASE_URL and TEST_REDIS_URL');
      }
    }

    const concurrency = this.configService.get('NOTIFICATION_QUEUE_CONCURRENCY', { infer: true });
    const maxAttempts = this.configService.get('NOTIFICATION_MAX_ATTEMPTS', { infer: true });
    const jobTimeoutMs = this.configService.get('NOTIFICATION_JOB_TIMEOUT_MS', { infer: true });

    this.dispatchQueue = new Queue(DISPATCH_QUEUE_NAME, {
      connection: { url: redisUrl, maxRetriesPerRequest: 1 },
      defaultJobOptions: {
        removeOnComplete: 200,
        removeOnFail: 200,
        attempts: maxAttempts,
        backoff: { type: 'exponential', delay: 1000 },
      },
    });
    this.dispatchQueue.on('error', () =>
      this.logger.warn('Notification dispatch queue connection interrupted'),
    );

    this.dispatchWorker = new Worker<{ notificationId?: string }>(
      DISPATCH_QUEUE_NAME,
      async (job) => {
        if (job.name === 'poll-events') {
          await this.pollAndEnqueue();
          return;
        }
        if (!job.data.notificationId) return;
        const result = await this.withTimeout(
          this.deliveryService.deliverNotification(job.data.notificationId),
          jobTimeoutMs,
        );
        if (result.retryNeeded) {
          throw new RetryableNotificationDeliveryError(
            `Retryable delivery failure for notification ${job.data.notificationId}`,
          );
        }
      },
      {
        connection: { url: redisUrl },
        concurrency,
      },
    );
    this.dispatchWorker.on('error', () =>
      this.logger.warn('Notification dispatch worker connection interrupted'),
    );

    this.reminderQueue = new Queue(REMINDER_QUEUE_NAME, {
      connection: { url: redisUrl, maxRetriesPerRequest: 1 },
      defaultJobOptions: {
        removeOnComplete: 100,
        removeOnFail: 100,
        attempts: 3,
        backoff: { type: 'exponential', delay: 2000 },
      },
    });
    this.reminderQueue.on('error', () =>
      this.logger.warn('Notification reminder queue connection interrupted'),
    );

    this.reminderWorker = new Worker<ReminderJobData>(
      REMINDER_QUEUE_NAME,
      async (job) => {
        await this.executeAppointmentReminder(job.data);
      },
      {
        connection: { url: redisUrl },
        concurrency: 2,
      },
    );
    this.reminderWorker.on('error', () =>
      this.logger.warn('Notification reminder worker connection interrupted'),
    );

    const pollMs = this.configService.get('NOTIFICATION_POLL_INTERVAL_MS', { infer: true });
    this.pollTimer = setInterval(() => {
      void this.pollAndEnqueue().catch(() => undefined);
    }, pollMs);
    this.pollTimer.unref();
  }

  async enqueueDelivery(notificationId: string): Promise<void> {
    if (!this.dispatchQueue) {
      await this.deliveryService.deliverNotification(notificationId);
      return;
    }
    await this.dispatchQueue
      .add('deliver', { notificationId }, { jobId: `deliver_${notificationId}` })
      .catch((error: unknown) =>
        this.logger.warn(
          `Failed to enqueue notification; reconciliation will recover it: ${
            error instanceof Error ? error.message : String(error)
          }`,
        ),
      );
  }

  async pollAndEnqueue(since?: Date): Promise<{
    processedEvents: number;
    createdNotifications: number;
  }> {
    return this.eventConsumer.processPendingEvents(
      {
        enqueueDelivery: (id) => this.enqueueDelivery(id),
        onAppointmentScheduled: async (consultationId) => {
          await this.scheduleAppointmentReminder(consultationId);
        },
        onAppointmentCancelled: async (consultationId) => {
          await this.cancelAppointmentReminder(consultationId);
        },
      },
      since,
    );
  }

  async scheduleAppointmentReminder(
    consultationId: string,
    overrideLeadMinutes?: number,
  ): Promise<{ scheduled: boolean; reason?: string; jobId?: string }> {
    const leadMinutes =
      overrideLeadMinutes ??
      this.configService.get('APPOINTMENT_REMINDER_LEAD_MINUTES', { infer: true });

    if (!leadMinutes || leadMinutes <= 0) {
      return { scheduled: false, reason: 'reminder_policy_disabled' };
    }

    const consultation = await this.prisma.consultation.findUnique({
      where: { id: consultationId },
      select: {
        id: true,
        status: true,
        scheduledAt: true,
        bookingVersion: true,
      },
    });

    if (
      !consultation ||
      (consultation.status !== ConsultationStatus.scheduled &&
        consultation.status !== ConsultationStatus.pending)
    ) {
      await this.cancelAppointmentReminder(consultationId);
      return { scheduled: false, reason: 'appointment_not_active' };
    }

    // Invalidate any previous reminder job for this appointment before scheduling the updated version
    await this.cancelAppointmentReminder(consultationId);

    const remindAtMs = consultation.scheduledAt.getTime() - leadMinutes * 60 * 1000;
    const delayMs = Math.max(0, remindAtMs - Date.now());
    const jobId = this.reminderJobId(consultationId);

    if (!this.reminderQueue) {
      return { scheduled: false, reason: 'queue_unavailable' };
    }

    await this.reminderQueue.add(
      'appointment-reminder',
      {
        consultationId: consultation.id,
        bookingVersion: consultation.bookingVersion,
        scheduledAtIso: consultation.scheduledAt.toISOString(),
      },
      {
        jobId,
        delay: delayMs,
      },
    );

    return { scheduled: true, jobId };
  }

  async cancelAppointmentReminder(consultationId: string): Promise<boolean> {
    if (!this.reminderQueue) return false;
    const job = await this.reminderQueue.getJob(this.reminderJobId(consultationId));
    if (!job) return false;
    await job.remove().catch(() => undefined);
    return true;
  }

  async executeAppointmentReminder(
    data: ReminderJobData,
  ): Promise<{ delivered: boolean; reason?: string }> {
    const consultation = await this.prisma.consultation.findUnique({
      where: { id: data.consultationId },
      select: {
        id: true,
        patientId: true,
        doctorId: true,
        status: true,
        scheduledAt: true,
        bookingVersion: true,
      },
    });

    if (!consultation) {
      return { delivered: false, reason: 'appointment_missing' };
    }
    if (
      consultation.status !== ConsultationStatus.scheduled &&
      consultation.status !== ConsultationStatus.pending
    ) {
      return { delivered: false, reason: 'appointment_no_longer_active' };
    }
    if (
      consultation.bookingVersion !== data.bookingVersion ||
      consultation.scheduledAt.toISOString() !== data.scheduledAtIso
    ) {
      return { delivered: false, reason: 'appointment_rescheduled_obsolete_job' };
    }

    const recipients = [consultation.patientId, consultation.doctorId];
    for (const userId of recipients) {
      const id = await this.eventConsumer.createNotificationFromIntent({
        recipientId: userId,
        templateKey: 'appointment.reminder',
        dedupKey: `reminder:${consultation.id}:v${consultation.bookingVersion}:${userId}`,
        resourceType: 'appointment',
        resourceId: consultation.id,
      });
      if (id) {
        await this.enqueueDelivery(id);
      }
    }

    return { delivered: true };
  }

  async getQueueStats(): Promise<{
    dispatchWaiting: number;
    dispatchFailed: number;
    remindersDelayed: number;
  }> {
    if (!this.dispatchQueue || !this.reminderQueue) {
      return { dispatchWaiting: 0, dispatchFailed: 0, remindersDelayed: 0 };
    }
    const [dispatchWaiting, dispatchFailed, remindersDelayed] = await Promise.all([
      this.dispatchQueue.getWaitingCount(),
      this.dispatchQueue.getFailedCount(),
      this.reminderQueue.getDelayedCount(),
    ]);
    return { dispatchWaiting, dispatchFailed, remindersDelayed };
  }

  private reminderJobId(consultationId: string): string {
    return `reminder_appt_${consultationId}`;
  }

  private async withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
    let handle: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_resolve, reject) => {
          handle = setTimeout(
            () => reject(new RetryableNotificationDeliveryError('Notification delivery timeout')),
            timeoutMs,
          );
          handle.unref();
        }),
      ]);
    } finally {
      if (handle) clearTimeout(handle);
    }
  }

  async beforeApplicationShutdown(): Promise<void> {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
    }
    await this.dispatchWorker?.close();
    await this.reminderWorker?.close();
    await this.dispatchQueue?.close();
    await this.reminderQueue?.close();
  }
}
