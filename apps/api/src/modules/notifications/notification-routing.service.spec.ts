import { NotificationCategory, NotificationChannel, UserRole, UserStatus } from '@prisma/client';
import {
  NotificationRoutingService,
  type NotificationPreferenceSnapshot,
} from './notification-routing.service';

describe('NotificationRoutingService (unit)', () => {
  const service = new NotificationRoutingService();

  const allEnabled: NotificationPreferenceSnapshot = {
    appointmentReminders: true,
    doctorReplies: true,
    scanResults: true,
    planReminders: true,
    consultationRequests: true,
    patientMessages: true,
    settlementUpdates: true,
    emailEnabled: true,
    pushEnabled: true,
    inAppEnabled: true,
    adminAlerts: {
      newDoctorApplications: true,
      failedPayments: true,
      settlementReminders: true,
      refundRequests: true,
    },
  };

  it('respects disabled optional category and channel preferences', () => {
    const disabledScan = service.evaluate({
      recipientRole: UserRole.patient,
      recipientStatus: UserStatus.active,
      recipientDeleted: false,
      templateKey: 'scan.completed',
      category: NotificationCategory.ai_scan,
      preferences: { ...allEnabled, scanResults: false },
      hasActiveDevices: true,
      hasEmailCopy: false,
    });
    expect(disabledScan.allowed).toBe(false);
    expect(disabledScan.skipReason).toBe('disabled_by_user_preference');

    const pushDisabled = service.evaluate({
      recipientRole: UserRole.patient,
      recipientStatus: UserStatus.active,
      recipientDeleted: false,
      templateKey: 'appointment.confirmed',
      category: NotificationCategory.appointment,
      preferences: { ...allEnabled, pushEnabled: false },
      hasActiveDevices: true,
      hasEmailCopy: true,
    });
    expect(pushDisabled.allowed).toBe(true);
    expect(pushDisabled.channels).toContain(NotificationChannel.in_app);
    expect(pushDisabled.channels).toContain(NotificationChannel.email);
    expect(pushDisabled.channels).not.toContain(NotificationChannel.push);
  });

  it('enforces mandatory security, payment, and verification alerts even when optional toggles are disabled', () => {
    const allDisabled: NotificationPreferenceSnapshot = {
      appointmentReminders: false,
      doctorReplies: false,
      scanResults: false,
      planReminders: false,
      consultationRequests: false,
      patientMessages: false,
      settlementUpdates: false,
      emailEnabled: false,
      pushEnabled: false,
      inAppEnabled: false,
      adminAlerts: {},
    };

    const secDecision = service.evaluate({
      recipientRole: UserRole.patient,
      recipientStatus: UserStatus.active,
      recipientDeleted: false,
      templateKey: 'security.password_changed',
      category: NotificationCategory.security,
      preferences: allDisabled,
      hasActiveDevices: true,
      hasEmailCopy: true,
    });
    expect(secDecision.allowed).toBe(true);
    expect(secDecision.mandatory).toBe(true);
    expect(secDecision.channels).toEqual([
      NotificationChannel.in_app,
      NotificationChannel.realtime,
      NotificationChannel.push,
      NotificationChannel.email,
    ]);
  });

  it('blocks deleted users completely, restricts suspended users to mandatory alerts, and enforces admin alert toggles', () => {
    const deleted = service.evaluate({
      recipientRole: UserRole.patient,
      recipientStatus: UserStatus.deleted,
      recipientDeleted: true,
      templateKey: 'security.password_changed',
      category: NotificationCategory.security,
      preferences: allEnabled,
      hasActiveDevices: true,
      hasEmailCopy: true,
    });
    expect(deleted.allowed).toBe(false);

    const suspendedOptional = service.evaluate({
      recipientRole: UserRole.doctor,
      recipientStatus: UserStatus.suspended,
      recipientDeleted: false,
      templateKey: 'chat.message_received',
      category: NotificationCategory.chat,
      preferences: allEnabled,
      hasActiveDevices: true,
      hasEmailCopy: false,
    });
    expect(suspendedOptional.allowed).toBe(false);

    const adminDisabled = service.evaluate({
      recipientRole: UserRole.admin,
      recipientStatus: UserStatus.active,
      recipientDeleted: false,
      templateKey: 'admin.new_doctor_application',
      category: NotificationCategory.admin,
      preferences: { ...allEnabled, adminAlerts: { newDoctorApplications: false } },
      hasActiveDevices: true,
      hasEmailCopy: false,
    });
    expect(adminDisabled.allowed).toBe(false);
  });
});
