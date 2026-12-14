import { Injectable } from '@nestjs/common';
import { MailService } from '../../common/mail/mail.module';
import type {
  EmailNotificationInput,
  EmailNotificationProviderPort,
  EmailSendResult,
} from './notification-providers.ports';

@Injectable()
export class MailModuleEmailNotificationProvider implements EmailNotificationProviderPort {
  constructor(private readonly mailService: MailService) {}

  async sendEmail(input: EmailNotificationInput): Promise<EmailSendResult> {
    try {
      const result = await this.mailService.sendNotificationEmail({
        toEmail: input.toEmail,
        subject: input.subject,
        textBody: input.textBody,
        templateKey: input.templateKey,
      });
      return {
        accepted: true,
        providerMessageId: result.messageId,
        retryable: false,
      };
    } catch (error: unknown) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String(error.code)
          : 'smtp/delivery_failed';
      const permanentCodes = new Set(['EENVELOPE', 'EADDRESS', '550', '551', '553']);
      return {
        accepted: false,
        retryable: !permanentCodes.has(code),
        errorCode: code.slice(0, 80),
        errorMessage: error instanceof Error ? error.message.slice(0, 200) : 'Email delivery error',
      };
    }
  }
}
