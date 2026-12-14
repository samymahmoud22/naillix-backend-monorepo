import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvConfig } from '../../common/config/env.validation';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import { StorageService } from '../../common/storage/storage.service';
import { NotificationQueueService } from '../notifications/notification-queue.service';

export type ComponentHealthState =
  'healthy' | 'unavailable' | 'degraded' | 'not_configured' | 'pending_business_approval';

@Injectable()
export class AdminSystemHealthService {
  constructor(
    private readonly configService: ConfigService<EnvConfig, true>,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly storage: StorageService,
    @Optional()
    private readonly notificationQueue?: NotificationQueueService,
  ) {}

  /**
   * Restricted administrative operational status snapshot.
   * Never exposes env var values, connection strings, secrets, or raw stack traces.
   */
  async getOperationalStatus() {
    const [dbCheck, redisCheck, storageCheck, queueStats] = await Promise.all([
      this.prisma.checkHealth(),
      this.redis.checkHealth(),
      this.storage.checkHealth(),
      this.notificationQueue
        ? this.notificationQueue.getQueueStats()
        : Promise.resolve({ dispatchWaiting: 0, dispatchFailed: 0, remindersDelayed: 0 }),
    ]);

    const paymobMode = this.configService.get('PAYMOB_MODE', { infer: true });
    const fcmConfigured =
      Boolean(this.configService.get('FIREBASE_USE_ADC', { infer: true })) ||
      Boolean(this.configService.get('FIREBASE_PROJECT_ID', { infer: true }));
    const livekitConfigured = Boolean(this.configService.get('LIVEKIT_API_URL', { infer: true }));
    const commissionConfigured = Boolean(
      this.configService.get('APPROVED_COMMISSION', { infer: true }),
    );
    const settlementCutoffConfigured = Boolean(
      this.configService.get('SETTLEMENT_CUTOFF', { infer: true }),
    );

    const components: Record<string, { status: ComponentHealthState; note?: string }> = {
      postgresql: {
        status: dbCheck.status === 'up' ? 'healthy' : 'unavailable',
      },
      redis: {
        status: redisCheck.status === 'up' ? 'healthy' : 'unavailable',
      },
      objectStorage: {
        status: storageCheck.status === 'up' ? 'healthy' : 'unavailable',
      },
      notificationWorkers: {
        status:
          redisCheck.status === 'up'
            ? queueStats.dispatchFailed > 0
              ? 'degraded'
              : 'healthy'
            : 'unavailable',
      },
      emailTransport: {
        status: this.configService.get('SMTP_HOST', { infer: true }) ? 'healthy' : 'not_configured',
      },
      livekitVideo: {
        status: livekitConfigured ? 'healthy' : 'not_configured',
        note: livekitConfigured ? undefined : 'PEND-04 production selection open',
      },
      paymobPayments: {
        status: paymobMode === 'disabled' ? 'not_configured' : 'healthy',
        note: paymobMode === 'disabled' ? 'PENDING_CONFIGURATION' : undefined,
      },
      firebaseFcm: {
        status: fcmConfigured ? 'healthy' : 'not_configured',
        note: fcmConfigured ? undefined : 'PENDING_CONFIGURATION (deterministic local fallback)',
      },
      doctorPayoutProvider: {
        status: 'not_configured',
        note: 'PENDING_PROVIDER_CONFIGURATION (PEND-05)',
      },
      commissionPolicy: {
        status: commissionConfigured ? 'healthy' : 'pending_business_approval',
        note: commissionConfigured ? undefined : 'PENDING_BUSINESS_APPROVAL',
      },
      settlementScheduleCutoff: {
        status: settlementCutoffConfigured ? 'healthy' : 'pending_business_approval',
      },
    };

    return {
      overallStatus:
        dbCheck.status === 'up' && redisCheck.status === 'up' && storageCheck.status === 'up'
          ? 'healthy'
          : 'degraded',
      components,
      queueSummary: queueStats,
      mfaStatus: 'PENDING_PRODUCTION_IMPLEMENTATION',
      checkedAt: new Date().toISOString(),
    };
  }
}
