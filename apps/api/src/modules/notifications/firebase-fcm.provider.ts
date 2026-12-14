import { randomUUID } from 'node:crypto';
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  applicationDefault,
  cert,
  deleteApp,
  getApps,
  initializeApp,
  type App,
} from 'firebase-admin/app';
import { getMessaging, type Messaging, type MulticastMessage } from 'firebase-admin/messaging';
import type { EnvConfig } from '../../common/config/env.validation';
import type {
  PushBatchResult,
  PushDeviceDeliveryOutcome,
  PushMessageInput,
  PushNotificationProviderPort,
} from './notification-providers.ports';

const FCM_MAX_MULTICAST_TOKENS = 500;

const PERMANENT_INVALID_TOKEN_CODES = new Set<string>([
  'messaging/invalid-registration-token',
  'messaging/registration-token-not-registered',
  'messaging/mismatched-credential',
]);

const RETRYABLE_FCM_ERROR_CODES = new Set<string>([
  'messaging/internal-error',
  'messaging/server-unavailable',
  'messaging/message-rate-exceeded',
  'messaging/device-message-rate-exceeded',
  'messaging/too-many-requests',
  'messaging/unknown-error',
]);

/**
 * Firebase Cloud Messaging (HTTP v1 via official firebase-admin SDK) provider.
 * Falls back cleanly to deterministic local/test mode when credentials are unconfigured
 * (preserving PENDING_CONFIGURATION without falsely claiming live push delivery).
 */
@Injectable()
export class FirebaseFcmPushProvider implements PushNotificationProviderPort, OnModuleDestroy {
  private readonly logger = new Logger(FirebaseFcmPushProvider.name);
  private readonly firebaseApp: App | null = null;
  private readonly messaging: Messaging | null = null;
  private readonly liveConfigured: boolean;

  constructor(configService: ConfigService<EnvConfig, true>) {
    const projectId = configService.get('FIREBASE_PROJECT_ID', { infer: true });
    const clientEmail = configService.get('FIREBASE_CLIENT_EMAIL', { infer: true });
    const privateKeyRaw = configService.get('FIREBASE_PRIVATE_KEY', { infer: true });
    const useAdc = configService.get('FIREBASE_USE_ADC', { infer: true });

    if (projectId && clientEmail && privateKeyRaw) {
      const appName = `naillix-fcm-${randomUUID().slice(0, 8)}`;
      const privateKey = privateKeyRaw.replace(/\\n/g, '\n');
      this.firebaseApp = initializeApp(
        {
          projectId,
          credential: cert({
            projectId,
            clientEmail,
            privateKey,
          }),
        },
        appName,
      );
      this.messaging = getMessaging(this.firebaseApp);
      this.liveConfigured = true;
      this.logger.log(`Firebase Admin SDK initialized with service account [project=${projectId}]`);
    } else if (useAdc) {
      const appName = `naillix-fcm-adc-${randomUUID().slice(0, 8)}`;
      this.firebaseApp = initializeApp(
        {
          ...(projectId ? { projectId } : {}),
          credential: applicationDefault(),
        },
        appName,
      );
      this.messaging = getMessaging(this.firebaseApp);
      this.liveConfigured = true;
      this.logger.log('Firebase Admin SDK initialized with Application Default Credentials');
    } else {
      this.liveConfigured = false;
      this.logger.log(
        'Firebase credentials not configured; using deterministic local push provider (FCM=PENDING_CONFIGURATION)',
      );
    }
  }

  isLiveConfigured(): boolean {
    return this.liveConfigured;
  }

  getMode(): 'fcm_live' | 'deterministic_test' {
    return this.liveConfigured ? 'fcm_live' : 'deterministic_test';
  }

  async sendBatch(input: PushMessageInput): Promise<PushBatchResult> {
    if (input.devices.length === 0) {
      return { mode: this.getMode(), outcomes: [] };
    }

    if (!this.messaging) {
      return this.sendDeterministicLocal(input);
    }

    const outcomes: PushDeviceDeliveryOutcome[] = [];
    const dataPayload: Record<string, string> = {
      notificationId: input.notificationId,
      category: input.category,
      type: input.type,
      ...(input.deepLink ? { deepLink: input.deepLink } : {}),
      ...(input.resourceType ? { resourceType: input.resourceType } : {}),
      ...(input.resourceId ? { resourceId: input.resourceId } : {}),
    };

    for (let offset = 0; offset < input.devices.length; offset += FCM_MAX_MULTICAST_TOKENS) {
      const chunk = input.devices.slice(offset, offset + FCM_MAX_MULTICAST_TOKENS);
      const message: MulticastMessage = {
        tokens: chunk.map((d) => d.token),
        notification: {
          title: input.title,
          body: input.body,
        },
        data: dataPayload,
        android: {
          priority: 'high',
          notification: {
            channelId: `naillix_${input.category}`,
          },
        },
        apns: {
          headers: {
            'apns-priority': '10',
          },
          payload: {
            aps: {
              sound: 'default',
            },
          },
        },
      };

      try {
        const batchResponse = await this.messaging.sendEachForMulticast(message);
        batchResponse.responses.forEach((resp, idx) => {
          const device = chunk[idx];
          if (resp.success) {
            outcomes.push({
              deviceId: device.deviceId,
              providerAccepted: true,
              providerMessageId: resp.messageId,
              invalidToken: false,
              retryable: false,
            });
          } else {
            const code = resp.error?.code ?? 'messaging/unknown-error';
            const classified = FirebaseFcmPushProvider.classifyFcmError(code);
            outcomes.push({
              deviceId: device.deviceId,
              providerAccepted: false,
              invalidToken: classified.invalidToken,
              retryable: classified.retryable,
              errorCode: code,
              errorMessage: resp.error?.message?.slice(0, 200) ?? 'FCM delivery failed',
            });
          }
        });
      } catch (error: unknown) {
        const code =
          typeof error === 'object' && error !== null && 'code' in error
            ? String(error.code)
            : 'fcm/transport-error';
        const classified = FirebaseFcmPushProvider.classifyFcmError(code);
        for (const device of chunk) {
          outcomes.push({
            deviceId: device.deviceId,
            providerAccepted: false,
            invalidToken: classified.invalidToken,
            retryable: classified.retryable,
            errorCode: code,
            errorMessage: 'FCM multicast transport error',
          });
        }
      }
    }

    return { mode: 'fcm_live', outcomes };
  }

  static classifyFcmError(code: string): { invalidToken: boolean; retryable: boolean } {
    if (PERMANENT_INVALID_TOKEN_CODES.has(code)) {
      return { invalidToken: true, retryable: false };
    }
    if (
      RETRYABLE_FCM_ERROR_CODES.has(code) ||
      code.includes('timeout') ||
      code.includes('network') ||
      code.includes('transport')
    ) {
      return { invalidToken: false, retryable: true };
    }
    return { invalidToken: false, retryable: false };
  }

  private sendDeterministicLocal(input: PushMessageInput): PushBatchResult {
    const outcomes: PushDeviceDeliveryOutcome[] = input.devices.map((device) => {
      if (device.token.startsWith('fcm-invalid-')) {
        return {
          deviceId: device.deviceId,
          providerAccepted: false,
          invalidToken: true,
          retryable: false,
          errorCode: 'messaging/registration-token-not-registered',
          errorMessage: 'Simulated unregistered FCM token',
        };
      }
      if (device.token.startsWith('fcm-retry-')) {
        return {
          deviceId: device.deviceId,
          providerAccepted: false,
          invalidToken: false,
          retryable: true,
          errorCode: 'messaging/server-unavailable',
          errorMessage: 'Simulated temporary FCM outage',
        };
      }
      if (device.token.startsWith('fcm-perm-')) {
        return {
          deviceId: device.deviceId,
          providerAccepted: false,
          invalidToken: false,
          retryable: false,
          errorCode: 'messaging/invalid-payload',
          errorMessage: 'Simulated permanent payload rejection',
        };
      }
      return {
        deviceId: device.deviceId,
        providerAccepted: true,
        providerMessageId: `det-fcm-${randomUUID()}`,
        invalidToken: false,
        retryable: false,
      };
    });

    return {
      mode: 'deterministic_test',
      outcomes,
    };
  }

  async onModuleDestroy(): Promise<void> {
    if (this.firebaseApp && getApps().some((a) => a.name === this.firebaseApp?.name)) {
      await deleteApp(this.firebaseApp).catch(() => undefined);
    }
  }
}
