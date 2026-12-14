import { Injectable } from '@nestjs/common';
import { NotificationCategory, NotificationChannel, UserRole, UserStatus } from '@prisma/client';
import type { NotificationTemplateKey } from './notification-template.service';

export interface NotificationPreferenceSnapshot {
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
  adminAlerts: Record<string, boolean>;
}

export interface RoutingInput {
  recipientRole: UserRole;
  recipientStatus: UserStatus;
  recipientDeleted: boolean;
  templateKey: NotificationTemplateKey;
  category: NotificationCategory;
  preferences: NotificationPreferenceSnapshot;
  hasActiveDevices: boolean;
  hasEmailCopy: boolean;
  suppressPushForActivePresence?: boolean;
}

export interface RoutingDecision {
  allowed: boolean;
  mandatory: boolean;
  channels: NotificationChannel[];
  skipReason?: string;
}

const MANDATORY_TEMPLATES = new Set<NotificationTemplateKey>([
  'security.password_changed',
  'security.password_reset_completed',
  'security.refresh_token_reuse',
  'security.logout_all',
  'settlement.bank_changed',
  'payment.confirmed',
  'payment.failed',
  'payment.reconciliation_required',
  'payment.refund_requested',
  'payment.refund_completed',
  'verification.submitted',
  'verification.resubmitted',
  'verification.approved',
  'verification.changes_requested',
  'verification.rejected',
]);

@Injectable()
export class NotificationRoutingService {
  isMandatory(templateKey: NotificationTemplateKey, category: NotificationCategory): boolean {
    return (
      category === NotificationCategory.security ||
      category === NotificationCategory.payment ||
      category === NotificationCategory.verification ||
      MANDATORY_TEMPLATES.has(templateKey)
    );
  }

  evaluate(input: RoutingInput): RoutingDecision {
    if (input.recipientDeleted || input.recipientStatus === UserStatus.deleted) {
      return { allowed: false, mandatory: false, channels: [], skipReason: 'recipient_deleted' };
    }

    const mandatory = this.isMandatory(input.templateKey, input.category);

    // Suspended accounts only receive mandatory security/account notices, never optional operational notices
    if (input.recipientStatus === UserStatus.suspended && !mandatory) {
      return { allowed: false, mandatory: false, channels: [], skipReason: 'recipient_suspended' };
    }

    if (!mandatory && !this.isCategoryAllowedByPreferences(input)) {
      return {
        allowed: false,
        mandatory: false,
        channels: [],
        skipReason: 'disabled_by_user_preference',
      };
    }

    const channels: NotificationChannel[] = [];

    if (mandatory || input.preferences.inAppEnabled) {
      channels.push(NotificationChannel.in_app);
      channels.push(NotificationChannel.realtime);
    }

    if (
      input.hasActiveDevices &&
      (mandatory || input.preferences.pushEnabled) &&
      !input.suppressPushForActivePresence
    ) {
      channels.push(NotificationChannel.push);
    }

    if (input.hasEmailCopy && (mandatory || input.preferences.emailEnabled)) {
      channels.push(NotificationChannel.email);
    }

    if (channels.length === 0) {
      return {
        allowed: false,
        mandatory,
        channels: [],
        skipReason: 'all_channels_disabled',
      };
    }

    return {
      allowed: true,
      mandatory,
      channels,
    };
  }

  private isCategoryAllowedByPreferences(input: RoutingInput): boolean {
    const p = input.preferences;

    if (input.category === NotificationCategory.admin) {
      if (input.recipientRole !== UserRole.admin) return false;
      if (input.templateKey === 'admin.new_doctor_application') {
        return p.adminAlerts.newDoctorApplications !== false;
      }
      if (input.templateKey === 'admin.payment_reconciliation_required') {
        return p.adminAlerts.failedPayments !== false;
      }
      if (input.templateKey === 'admin.settlement_review_required') {
        return p.adminAlerts.settlementReminders !== false;
      }
      if (input.templateKey === 'admin.refund_requested') {
        return p.adminAlerts.refundRequests !== false;
      }
      return true;
    }

    if (input.category === NotificationCategory.appointment) {
      return input.recipientRole === UserRole.doctor
        ? p.consultationRequests
        : p.appointmentReminders;
    }

    if (input.category === NotificationCategory.consultation) {
      if (input.recipientRole === UserRole.doctor) {
        return p.consultationRequests;
      }
      return p.appointmentReminders;
    }

    if (input.category === NotificationCategory.chat) {
      return input.recipientRole === UserRole.doctor ? p.patientMessages : p.doctorReplies;
    }

    if (input.category === NotificationCategory.ai_scan) {
      return p.scanResults;
    }

    if (input.category === NotificationCategory.subscription) {
      return p.planReminders;
    }

    if (input.category === NotificationCategory.settlement) {
      return input.recipientRole === UserRole.doctor ? p.settlementUpdates : true;
    }

    return true;
  }
}
