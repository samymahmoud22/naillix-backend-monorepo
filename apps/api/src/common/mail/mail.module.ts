import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OtpPurpose } from '@prisma/client';
import * as nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import type { EnvConfig } from '../config/env.validation';

export interface SendOtpEmailParams {
  toEmail: string;
  fullName: string;
  otpCode: string;
  purpose: OtpPurpose;
  expiresInMinutes: number;
}

export interface SendVerificationEmailParams {
  toEmail: string;
  fullName: string;
  event: 'submitted' | 'approved' | 'changes_requested' | 'rejected';
  reason?: string | null;
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter;
  private readonly fromAddress: string;

  constructor(configService: ConfigService<EnvConfig, true>) {
    const host = configService.get('SMTP_HOST', { infer: true });
    const port = configService.get('SMTP_PORT', { infer: true });
    const secure = configService.get('SMTP_SECURE', { infer: true });
    const user = configService.get('SMTP_USER', { infer: true });
    const pass = configService.get('SMTP_PASSWORD', { infer: true });
    this.fromAddress = configService.get('EMAIL_FROM_ADDRESS', { infer: true });

    this.transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      ...(user && pass ? { auth: { user, pass } } : {}),
    });
  }

  /**
   * Sends a 6-digit OTP email via local Mailpit SMTP (or configured SMTP relay).
   * SECURITY INVARIANT: Never logs the OTP value or email body.
   */
  async sendOtpEmail(params: SendOtpEmailParams): Promise<void> {
    const subjectByPurpose: Record<OtpPurpose, string> = {
      [OtpPurpose.email_verify]: 'Naillix — Verify your email address',
      [OtpPurpose.password_reset]: 'Naillix — Your password reset code',
      [OtpPurpose.doctor_invite]: 'Naillix — Complete your doctor invitation',
    };

    const headingByPurpose: Record<OtpPurpose, string> = {
      [OtpPurpose.email_verify]: 'Verify your Naillix email address',
      [OtpPurpose.password_reset]: 'Reset your Naillix password',
      [OtpPurpose.doctor_invite]: 'Accept your Naillix doctor invitation',
    };

    const subject = subjectByPurpose[params.purpose];
    const heading = headingByPurpose[params.purpose];

    const textBody = [
      `Hello ${params.fullName},`,
      '',
      `${heading}:`,
      `Verification code: ${params.otpCode}`,
      '',
      `This single-use code expires in ${params.expiresInMinutes} minutes.`,
      'If you did not request this code, you can safely ignore this email.',
    ].join('\n');

    await this.transporter.sendMail({
      from: this.fromAddress,
      to: params.toEmail,
      subject,
      text: textBody,
    });

    this.logger.log(`Dispatched transactional OTP email [purpose=${params.purpose}]`);
  }

  /**
   * Sends a doctor verification lifecycle notification email via Mailpit / SMTP.
   * SECURITY INVARIANT: Never includes document contents, National ID numbers, or presigned URLs.
   */
  async sendDoctorVerificationEmail(params: SendVerificationEmailParams): Promise<void> {
    const subjectMap: Record<SendVerificationEmailParams['event'], string> = {
      submitted: 'Naillix — Verification application submitted',
      approved: 'Naillix — Your doctor verification is approved',
      changes_requested: 'Naillix — Action required for your doctor verification',
      rejected: 'Naillix — Update on your doctor verification application',
    };

    const bodyLines: string[] = [`Hello Dr. ${params.fullName},`, ''];

    if (params.event === 'submitted') {
      bodyLines.push(
        'We have received your verification application and uploaded credentials.',
        'Our administrative review team will review your documents shortly.',
      );
    } else if (params.event === 'approved') {
      bodyLines.push(
        'Your medical license and credentials have been verified and approved.',
        'Once your Naillix Pro plan is active, your profile is eligible to appear in the doctor directory.',
      );
    } else if (params.event === 'changes_requested') {
      bodyLines.push(
        'Additional updates are required before your verification can be approved.',
        ...(params.reason ? [`Review notes: ${params.reason}`] : []),
        'Please replace any flagged documents in your dashboard and resubmit your application.',
      );
    } else {
      bodyLines.push(
        'Your doctor verification application was not approved at this time.',
        ...(params.reason ? [`Reason: ${params.reason}`] : []),
        'You may update your documents and resubmit your verification application for review.',
      );
    }

    bodyLines.push('', 'Thank you,', 'Naillix Verification Team');

    await this.transporter.sendMail({
      from: this.fromAddress,
      to: params.toEmail,
      subject: subjectMap[params.event],
      text: bodyLines.join('\n'),
    });

    this.logger.log(`Dispatched verification email [event=${params.event}]`);
  }

  /**
   * Sends a privacy-preserving localized notification email via SMTP / Mailpit.
   * SECURITY INVARIANT: Never logs recipient PII, email body, or sensitive payloads.
   */
  async sendNotificationEmail(params: {
    toEmail: string;
    subject: string;
    textBody: string;
    templateKey: string;
  }): Promise<{ messageId?: string }> {
    const info = await this.transporter.sendMail({
      from: this.fromAddress,
      to: params.toEmail,
      subject: params.subject,
      text: params.textBody,
    });
    this.logger.log(`Dispatched notification email [template=${params.templateKey}]`);
    return { messageId: typeof info.messageId === 'string' ? info.messageId : undefined };
  }
}

@Global()
@Module({
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
