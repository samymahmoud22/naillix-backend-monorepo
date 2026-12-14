import { Injectable, Logger, Optional } from '@nestjs/common';
import type { SendVerificationEmailParams } from '../../common/mail/mail.module';
import { NotificationQueueService } from '../notifications/notification-queue.service';

export interface VerificationNotificationPayload {
  doctorUserId: string;
  email: string;
  fullName: string;
  event: SendVerificationEmailParams['event'];
  reason?: string | null;
}

/**
 * Migrated in Phase 14 to trigger the centralized NotificationsModule pipeline.
 * Verification events are committed transactionally to `audit_logs` by DoctorVerificationService;
 * triggering `pollAndEnqueue()` dispatches in-app, realtime, push, and email notifications
 * through a single deduplicated pipeline with zero duplicate emails.
 */
@Injectable()
export class VerificationNotificationsService {
  private readonly logger = new Logger(VerificationNotificationsService.name);

  constructor(
    @Optional()
    private readonly notificationQueue?: NotificationQueueService,
  ) {}

  async notifyVerificationEvent(payload: VerificationNotificationPayload): Promise<void> {
    if (!this.notificationQueue) {
      this.logger.debug(
        `NotificationQueueService not bound; verification event [event=${payload.event}] will be recovered from audit_logs`,
      );
      return;
    }

    try {
      await this.notificationQueue.pollAndEnqueue(new Date(Date.now() - 15_000));
    } catch (error: unknown) {
      this.logger.warn(
        `Non-fatal error triggering verification notification dispatch [event=${payload.event}]: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
