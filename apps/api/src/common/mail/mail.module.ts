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
}

@Global()
@Module({
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
