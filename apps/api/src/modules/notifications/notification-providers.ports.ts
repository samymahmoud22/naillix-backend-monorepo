import type { DevicePlatform, NotificationCategory } from '@prisma/client';

export const PUSH_NOTIFICATION_PROVIDER_PORT = Symbol('PUSH_NOTIFICATION_PROVIDER_PORT');
export const EMAIL_NOTIFICATION_PROVIDER_PORT = Symbol('EMAIL_NOTIFICATION_PROVIDER_PORT');
export const REALTIME_NOTIFICATION_PROVIDER_PORT = Symbol('REALTIME_NOTIFICATION_PROVIDER_PORT');

export interface PushTargetDevice {
  deviceId: string;
  token: string;
  platform: DevicePlatform;
}

export interface PushMessageInput {
  notificationId: string;
  title: string;
  body: string;
  category: NotificationCategory;
  type: string;
  deepLink?: string | null;
  resourceType?: string | null;
  resourceId?: string | null;
  devices: PushTargetDevice[];
}

export interface PushDeviceDeliveryOutcome {
  deviceId: string;
  providerAccepted: boolean;
  providerMessageId?: string;
  invalidToken: boolean;
  retryable: boolean;
  errorCode?: string;
  errorMessage?: string;
}

export interface PushBatchResult {
  mode: 'fcm_live' | 'deterministic_test';
  outcomes: PushDeviceDeliveryOutcome[];
}

export interface PushNotificationProviderPort {
  isLiveConfigured(): boolean;
  getMode(): 'fcm_live' | 'deterministic_test';
  sendBatch(input: PushMessageInput): Promise<PushBatchResult>;
}

export interface EmailNotificationInput {
  toEmail: string;
  subject: string;
  textBody: string;
  templateKey: string;
}

export interface EmailSendResult {
  accepted: boolean;
  providerMessageId?: string;
  retryable: boolean;
  errorCode?: string;
  errorMessage?: string;
}

export interface EmailNotificationProviderPort {
  sendEmail(input: EmailNotificationInput): Promise<EmailSendResult>;
}

export interface RealtimeNotificationItemPayload {
  id: string;
  category: NotificationCategory;
  type: string;
  title: string;
  body: string;
  resourceType: string | null;
  resourceId: string | null;
  deepLink: string | null;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
}

export interface RealtimeNotificationProviderPort {
  emitNotificationCreated(
    userId: string,
    item: RealtimeNotificationItemPayload,
    unreadCount: number,
  ): Promise<void>;
  emitNotificationRead(
    userId: string,
    notificationId: string | null,
    readAt: string,
    unreadCount: number,
  ): Promise<void>;
}
