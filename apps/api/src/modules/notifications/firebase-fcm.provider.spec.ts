import { ConfigService } from '@nestjs/config';
import { DevicePlatform, NotificationCategory } from '@prisma/client';
import { FirebaseFcmPushProvider } from './firebase-fcm.provider';

describe('FirebaseFcmPushProvider (unit)', () => {
  const createUnconfiguredProvider = (): FirebaseFcmPushProvider => {
    const cfg = {
      get: jest.fn(() => undefined),
    } as unknown as ConfigService<never, true>;
    return new FirebaseFcmPushProvider(cfg);
  };

  it('classifies official FCM error codes accurately into invalid-token, retryable, and permanent categories', () => {
    expect(
      FirebaseFcmPushProvider.classifyFcmError('messaging/registration-token-not-registered'),
    ).toEqual({ invalidToken: true, retryable: false });
    expect(
      FirebaseFcmPushProvider.classifyFcmError('messaging/invalid-registration-token'),
    ).toEqual({ invalidToken: true, retryable: false });
    expect(FirebaseFcmPushProvider.classifyFcmError('messaging/server-unavailable')).toEqual({
      invalidToken: false,
      retryable: true,
    });
    expect(FirebaseFcmPushProvider.classifyFcmError('messaging/message-rate-exceeded')).toEqual({
      invalidToken: false,
      retryable: true,
    });
    expect(FirebaseFcmPushProvider.classifyFcmError('messaging/invalid-argument')).toEqual({
      invalidToken: false,
      retryable: false,
    });
  });

  it('uses deterministic local mode when Firebase credentials are not configured and simulates outcomes safely', async () => {
    const provider = createUnconfiguredProvider();
    expect(provider.isLiveConfigured()).toBe(false);
    expect(provider.getMode()).toBe('deterministic_test');

    const result = await provider.sendBatch({
      notificationId: '11111111-1111-4111-8111-111111111111',
      title: 'Test',
      body: 'Body',
      category: NotificationCategory.appointment,
      type: 'appointment.confirmed',
      devices: [
        {
          deviceId: 'd1',
          token: 'fcm-valid-device-token-123456',
          platform: DevicePlatform.android,
        },
        { deviceId: 'd2', token: 'fcm-invalid-device-token-1234', platform: DevicePlatform.ios },
        {
          deviceId: 'd3',
          token: 'fcm-retry-device-token-123456',
          platform: DevicePlatform.android,
        },
        { deviceId: 'd4', token: 'fcm-perm-device-token-1234567', platform: DevicePlatform.web },
      ],
    });

    expect(result.mode).toBe('deterministic_test');
    expect(result.outcomes).toHaveLength(4);
    expect(result.outcomes[0].providerAccepted).toBe(true);
    expect(result.outcomes[1].invalidToken).toBe(true);
    expect(result.outcomes[2].retryable).toBe(true);
    expect(result.outcomes[3].providerAccepted).toBe(false);
    expect(result.outcomes[3].retryable).toBe(false);
  });
});
