import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NotificationDeliveryStatus } from '@prisma/client';
import type { EnvConfig } from '../../common/config/env.validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NotificationDeliveryService } from './notification-delivery.service';
import { NotificationQueueService } from './notification-queue.service';

export interface NotificationReconciliationReport {
  recoveredEvents: number;
  createdNotifications: number;
  retriedDeliveries: number;
  replayedUndeliveredNotifications: number;
}

@Injectable()
export class NotificationReconciliationService {
  private readonly maxAttempts: number;

  constructor(
    private readonly prisma: PrismaService,
    configService: ConfigService<EnvConfig, true>,
    private readonly queueService: NotificationQueueService,
    private readonly deliveryService: NotificationDeliveryService,
  ) {
    this.maxAttempts = configService.get('NOTIFICATION_MAX_ATTEMPTS', { infer: true });
  }

  /**
   * Idempotent reconciliation pass recovering:
   * 1. Committed domain events without notifications.
   * 2. Notifications lacking delivery records (e.g. worker crashed right after DB insert).
   * 3. Retryable failed delivery records below maxAttempts.
   * Never mutates historical medical or financial records.
   */
  async reconcileAll(since?: Date): Promise<NotificationReconciliationReport> {
    const polled = await this.queueService.pollAndEnqueue(since);

    const lookback = since ?? new Date(Date.now() - 24 * 60 * 60 * 1000);

    // Notifications created recently that have zero delivery attempts
    const undelivered = await this.prisma.notification.findMany({
      where: {
        createdAt: { gte: lookback },
        deliveries: { none: {} },
      },
      select: { id: true },
      take: 100,
    });

    for (const row of undelivered) {
      await this.deliveryService.deliverNotification(row.id);
    }

    // Retryable failed deliveries below maxAttempts
    const retryable = await this.prisma.notificationDelivery.findMany({
      where: {
        status: { in: [NotificationDeliveryStatus.pending, NotificationDeliveryStatus.failed] },
        retryable: true,
        attempts: { lt: this.maxAttempts },
        updatedAt: { gte: lookback },
      },
      select: { notificationId: true },
      distinct: ['notificationId'],
      take: 100,
    });

    for (const row of retryable) {
      await this.deliveryService.deliverNotification(row.notificationId);
    }

    return {
      recoveredEvents: polled.processedEvents,
      createdNotifications: polled.createdNotifications,
      retriedDeliveries: retryable.length,
      replayedUndeliveredNotifications: undelivered.length,
    };
  }
}
