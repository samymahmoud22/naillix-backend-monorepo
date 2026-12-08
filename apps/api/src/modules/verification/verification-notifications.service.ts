import { Injectable, Logger } from '@nestjs/common';
import { MailService, type SendVerificationEmailParams } from '../../common/mail/mail.module';

export interface VerificationNotificationPayload {
  doctorUserId: string;
  email: string;
  fullName: string;
  event: SendVerificationEmailParams['event'];
  reason?: string | null;
}

/**
 * Phase 06 notification integration boundary for doctor verification events.
 * Account verification status notifications are security-sensitive transactional emails
 * dispatched via MailService (SMTP/Mailpit). Full in-app Notification feed persistence
 * and FCM push delivery belong to Phase 14.
 */
@Injectable()
export class VerificationNotificationsService {
  private readonly logger = new Logger(VerificationNotificationsService.name);

  constructor(private readonly mailService: MailService) {}

  async notifyVerificationEvent(payload: VerificationNotificationPayload): Promise<void> {
    try {
      await this.mailService.sendDoctorVerificationEmail({
        toEmail: payload.email,
        fullName: payload.fullName,
        event: payload.event,
        reason: payload.reason,
      });
    } catch (error: unknown) {
      this.logger.warn(
        `Non-fatal error dispatching verification email [event=${payload.event}]: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
