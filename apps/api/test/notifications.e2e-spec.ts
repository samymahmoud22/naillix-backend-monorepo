import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  DevicePlatform,
  NotificationCategory,
  PaymentChannel,
  PaymentEntityType,
  PaymentStatus,
  Prisma,
  PrismaClient,
} from '@prisma/client';
import { io as socketClient, type Socket } from 'socket.io-client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { RedisService } from '../src/common/redis/redis.service';
import {
  APPLE_OAUTH_VERIFIER,
  GOOGLE_OAUTH_VERIFIER,
  IOAuthProviderVerifier,
} from '../src/modules/auth/providers/oauth-verifier.interface';
import { NotificationDeliveryService } from '../src/modules/notifications/notification-delivery.service';
import { NotificationQueueService } from '../src/modules/notifications/notification-queue.service';

interface MailpitSearchResponse {
  messages?: Array<{ ID: string; Subject?: string }>;
}

interface MailpitMessageDetail {
  Subject?: string;
  Text?: string;
}

describe('Phase 14 — Notification Center, Devices, Preferences, Mailpit & Realtime Socket.IO (e2e)', () => {
  let app: INestApplication;
  let httpServer: Server;
  let baseUrl: string;
  let prisma: PrismaService;
  let redis: RedisService;
  let queueService: NotificationQueueService;
  let deliveryService: NotificationDeliveryService;
  let devDbPrisma: PrismaClient | null = null;
  let devDbUserCountBefore = 0;

  const trackedEmails: string[] = [];
  const openSockets: Socket[] = [];

  const mockGoogleVerifier: IOAuthProviderVerifier = {
    isConfigured: jest.fn(() => false),
    verifyIdToken: jest.fn(),
  };
  const mockAppleVerifier: IOAuthProviderVerifier = {
    isConfigured: jest.fn(() => false),
    verifyIdToken: jest.fn(),
  };

  const makeEmail = (prefix: string): string => {
    const email = `${prefix}.${randomUUID().slice(0, 8)}@naillix.test`;
    trackedEmails.push(email);
    return email;
  };

  const readLatestMail = async (
    recipientEmail: string,
    subjectSubstring?: string,
  ): Promise<MailpitMessageDetail> => {
    for (let attempt = 0; attempt < 25; attempt += 1) {
      const searchRes = await fetch(
        `http://localhost:8025/api/v1/search?query=${encodeURIComponent(`to:${recipientEmail}`)}`,
      );
      if (searchRes.ok) {
        const body = (await searchRes.json()) as MailpitSearchResponse;
        const msg = subjectSubstring
          ? body.messages?.find((m) => m.Subject?.includes(subjectSubstring))
          : body.messages?.[0];
        if (msg) {
          const detailRes = await fetch(`http://localhost:8025/api/v1/message/${msg.ID}`);
          if (detailRes.ok) {
            return (await detailRes.json()) as MailpitMessageDetail;
          }
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    throw new Error(`No Mailpit email found for ${recipientEmail}`);
  };

  const registerVerifyAndLogin = async (
    role: 'patient' | 'doctor',
    ip: string,
    password = 'Phase14Pass#2026',
  ): Promise<{ id: string; email: string; accessToken: string; refreshToken: string }> => {
    const email = makeEmail(`p14.e2e.${role}`);
    await request(httpServer)
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', ip)
      .send({
        email,
        password,
        confirmPassword: password,
        fullName: `Synthetic ${role}`,
        role,
        acceptTerms: true,
      })
      .expect(201);

    const otpMail = await readLatestMail(email, 'Verify your email');
    const otp = otpMail.Text?.match(/Verification code:\s*(\d{6})/)?.[1];
    if (!otp) throw new Error('Missing OTP');

    await request(httpServer)
      .post('/api/v1/auth/verify-email')
      .set('X-Forwarded-For', ip)
      .send({ email, code: otp })
      .expect(200);

    const loginRes = await request(httpServer)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', ip)
      .send({ email, password })
      .expect(200);

    const body = loginRes.body as {
      accessToken: string;
      refreshToken: string;
      user: { id: string };
    };
    return {
      id: body.user.id,
      email,
      accessToken: body.accessToken,
      refreshToken: body.refreshToken,
    };
  };

  const connectNotificationSocket = (token?: string): Promise<Socket> =>
    new Promise((resolve, reject) => {
      const s = socketClient(`${baseUrl}/notifications`, {
        transports: ['websocket'],
        auth: token ? { token } : {},
        reconnection: false,
      });
      openSockets.push(s);
      const timer = setTimeout(() => reject(new Error('Socket connect timeout')), 5000);
      s.once('connect', () => {
        clearTimeout(timer);
        resolve(s);
      });
      s.once('connect_error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.ARGON2_MEMORY_COST_KIB = '16384';
    process.env.ARGON2_TIME_COST = '2';

    if (!process.env.JWT_ACCESS_SECRET || process.env.JWT_ACCESS_SECRET.length < 32) {
      process.env.JWT_ACCESS_SECRET = `synthetic_p14_access_secret_${randomUUID()}`;
    }
    if (!process.env.JWT_REFRESH_SECRET || process.env.JWT_REFRESH_SECRET.length < 32) {
      process.env.JWT_REFRESH_SECRET = `synthetic_p14_refresh_secret_${randomUUID()}`;
    }

    if (process.env.DATABASE_URL && process.env.TEST_DATABASE_URL) {
      devDbPrisma = new PrismaClient({
        datasources: { db: { url: process.env.DATABASE_URL } },
      });
      await devDbPrisma.$connect();
      devDbUserCountBefore = await devDbPrisma.user.count();
    }

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(GOOGLE_OAUTH_VERIFIER)
      .useValue(mockGoogleVerifier)
      .overrideProvider(APPLE_OAUTH_VERIFIER)
      .useValue(mockAppleVerifier)
      .compile();

    app = moduleFixture.createNestApplication({ bufferLogs: true });
    configureApp(app);
    await app.init();
    await app.listen(0, '127.0.0.1');

    httpServer = app.getHttpServer() as Server;
    const addr = httpServer.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    prisma = moduleFixture.get(PrismaService);
    redis = moduleFixture.get(RedisService);
    queueService = moduleFixture.get(NotificationQueueService);
    deliveryService = moduleFixture.get(NotificationDeliveryService);
    await redis.clearTestRateLimitKeys();
  });

  afterAll(async () => {
    try {
      for (const s of openSockets) {
        if (s.connected) s.disconnect();
      }
      if (trackedEmails.length > 0) {
        const users = await prisma.user.findMany({
          where: { email: { in: trackedEmails } },
          select: { id: true },
        });
        const ids = users.map((u) => u.id);
        if (ids.length > 0) {
          await prisma.auditLog.deleteMany({
            where: { OR: [{ actorId: { in: ids } }, { targetId: { in: ids } }] },
          });
          await prisma.user.deleteMany({ where: { id: { in: ids } } });
        }
      }
      if (devDbPrisma) {
        const devDbUserCountAfter = await devDbPrisma.user.count();
        expect(devDbUserCountAfter).toBe(devDbUserCountBefore);
        await devDbPrisma.$disconnect();
      }
    } finally {
      if (redis) {
        await redis.clearTestRateLimitKeys().catch(() => undefined);
      }
      if (app) {
        await app.close();
      }
    }
  });

  it('1. enforces Notification Center cursor pagination, unread count, concurrent read updates, anti-IDOR, and mandatory security preference protection', async () => {
    const patientA = await registerVerifyAndLogin('patient', '10.140.1.1');
    const patientB = await registerVerifyAndLogin('patient', '10.140.1.2');

    // Unauthenticated blocked
    await request(httpServer).get('/api/v1/notifications').expect(401);

    // Seed 3 distinct notifications for patientA
    const created = await Promise.all([
      prisma.notification.create({
        data: {
          userId: patientA.id,
          category: NotificationCategory.appointment,
          type: 'appointment.confirmed',
          dedupKey: `e2e-n1-${randomUUID()}`,
          title: 'Appointment confirmed',
          body: 'Booking confirmed.',
          createdAt: new Date(Date.now() - 3000),
        },
      }),
      prisma.notification.create({
        data: {
          userId: patientA.id,
          category: NotificationCategory.ai_scan,
          type: 'scan.completed',
          dedupKey: `e2e-n2-${randomUUID()}`,
          title: 'Your AI scan update is ready',
          body: 'Informational guidance ready.',
          createdAt: new Date(Date.now() - 2000),
        },
      }),
      prisma.notification.create({
        data: {
          userId: patientA.id,
          category: NotificationCategory.security,
          type: 'security.password_changed',
          dedupKey: `e2e-n3-${randomUUID()}`,
          title: 'Password updated',
          body: 'Password changed.',
          createdAt: new Date(Date.now() - 1000),
        },
      }),
    ]);

    // Cursor pagination page 1 (limit=2) -> page 2 (remaining 1)
    const page1 = await request(httpServer)
      .get('/api/v1/notifications?limit=2')
      .set('Authorization', `Bearer ${patientA.accessToken}`)
      .expect(200);
    const body1 = page1.body as {
      items: Array<{ id: string }>;
      nextCursor: string | null;
      unreadCount: number;
    };
    expect(body1.items).toHaveLength(2);
    expect(body1.unreadCount).toBe(3);
    expect(body1.nextCursor).not.toBeNull();

    const page2 = await request(httpServer)
      .get(`/api/v1/notifications?limit=2&cursor=${encodeURIComponent(body1.nextCursor!)}`)
      .set('Authorization', `Bearer ${patientA.accessToken}`)
      .expect(200);
    const body2 = page2.body as { items: Array<{ id: string }>; nextCursor: string | null };
    expect(body2.items).toHaveLength(1);
    expect(body2.nextCursor).toBeNull();

    // Category filter
    const filtered = await request(httpServer)
      .get('/api/v1/notifications?category=ai_scan')
      .set('Authorization', `Bearer ${patientA.accessToken}`)
      .expect(200);
    expect((filtered.body as { items: Array<{ category: string }> }).items).toHaveLength(1);

    // Cross-user IDOR blocked (403)
    await request(httpServer)
      .get(`/api/v1/notifications/${created[0].id}`)
      .set('Authorization', `Bearer ${patientB.accessToken}`)
      .expect(403);
    await request(httpServer)
      .patch(`/api/v1/notifications/${created[0].id}/read`)
      .set('Authorization', `Bearer ${patientB.accessToken}`)
      .expect(403);

    // Concurrent mark-as-read on same notification is safe & idempotent
    const [r1, r2] = await Promise.all([
      request(httpServer)
        .patch(`/api/v1/notifications/${created[0].id}/read`)
        .set('Authorization', `Bearer ${patientA.accessToken}`),
      request(httpServer)
        .patch(`/api/v1/notifications/${created[0].id}/read`)
        .set('Authorization', `Bearer ${patientA.accessToken}`),
    ]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);

    const unreadAfterOne = await request(httpServer)
      .get('/api/v1/notifications/unread-count')
      .set('Authorization', `Bearer ${patientA.accessToken}`)
      .expect(200);
    expect(unreadAfterOne.body).toEqual({ unreadCount: 2 });

    // Mark all read -> unreadCount becomes 0
    const markAllRes = await request(httpServer)
      .post('/api/v1/notifications/read-all')
      .set('Authorization', `Bearer ${patientA.accessToken}`)
      .expect(200);
    expect(markAllRes.body).toMatchObject({ updatedCount: 2, unreadCount: 0 });

    // Preferences: channel toggles accepted, disabling securityAndPaymentAlerts rejected (400)
    await request(httpServer)
      .put('/api/v1/users/me/notification-preferences')
      .set('Authorization', `Bearer ${patientA.accessToken}`)
      .send({ securityAndPaymentAlerts: false })
      .expect(400);

    const prefRes = await request(httpServer)
      .put('/api/v1/users/me/notification-preferences')
      .set('Authorization', `Bearer ${patientA.accessToken}`)
      .send({ scanResults: false, pushEnabled: false, emailEnabled: false })
      .expect(200);
    expect(prefRes.body).toMatchObject({
      securityAndPaymentAlerts: true,
      scanResults: false,
      pushEnabled: false,
      emailEnabled: false,
    });
  });

  it('2. manages device tokens securely (masking, rotation, atomic account switch, logout deregistration)', async () => {
    const userA = await registerVerifyAndLogin('patient', '10.140.2.1');
    const userB = await registerVerifyAndLogin('patient', '10.140.2.2');

    const rawToken1 = `fcm-token-primary-${randomUUID()}`;
    const rawToken2 = `fcm-token-rotated-${randomUUID()}`;

    // Register token for User A; raw token MUST NOT be echoed in response
    const regRes = await request(httpServer)
      .post('/api/v1/notifications/devices')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({
        token: rawToken1,
        platform: DevicePlatform.android,
        deviceLabel: 'Pixel Test',
      })
      .expect(200);
    expect(JSON.stringify(regRes.body)).not.toContain(rawToken1);
    expect((regRes.body as { tokenPreview: string }).tokenPreview).toContain('...');

    // User B cannot rotate User A's token via previousToken (403)
    await request(httpServer)
      .post('/api/v1/notifications/devices')
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .send({
        token: `fcm-token-hijack-${randomUUID()}`,
        previousToken: rawToken1,
        platform: DevicePlatform.ios,
      })
      .expect(403);

    // User A rotates rawToken1 -> rawToken2
    await request(httpServer)
      .post('/api/v1/notifications/devices')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({
        token: rawToken2,
        previousToken: rawToken1,
        platform: DevicePlatform.android,
      })
      .expect(200);

    const listA = await request(httpServer)
      .get('/api/v1/notifications/devices')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .expect(200);
    expect((listA.body as unknown[]).length).toBe(1);

    // Atomic account switch: User B logs in on same physical device and registers rawToken2
    await request(httpServer)
      .post('/api/v1/notifications/devices')
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .send({
        token: rawToken2,
        platform: DevicePlatform.android,
      })
      .expect(200);

    const listAAfterSwitch = await request(httpServer)
      .get('/api/v1/notifications/devices')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .expect(200);
    expect((listAAfterSwitch.body as unknown[]).length).toBe(0);

    // Logout deregisters User B's session-bound device automatically
    await request(httpServer)
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${userB.accessToken}`)
      .send({ refreshToken: userB.refreshToken })
      .expect(200);

    const remainingActive = await prisma.deviceRegistration.count({
      where: { userId: userB.id, isActive: true },
    });
    expect(remainingActive).toBe(0);
  });

  it('3. delivers realtime Socket.IO /notifications to authorized user only, sends Mailpit email, and drops revoked sessions', async () => {
    const recipient = await registerVerifyAndLogin('patient', '10.140.3.1');
    const bystander = await registerVerifyAndLogin('patient', '10.140.3.2');

    // Unauthenticated socket rejected
    await expect(connectNotificationSocket(undefined)).rejects.toThrow();

    const recipientSocket = await connectNotificationSocket(recipient.accessToken);
    const bystanderSocket = await connectNotificationSocket(bystander.accessToken);

    const bystanderEvents: unknown[] = [];
    bystanderSocket.on('notification:created', (e) => bystanderEvents.push(e));

    const receivedPromise = new Promise<{ notification: { type: string }; unreadCount: number }>(
      (resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error('Did not receive realtime notification')),
          5000,
        );
        recipientSocket.once(
          'notification:created',
          (payload: { notification: { type: string }; unreadCount: number }) => {
            clearTimeout(timer);
            resolve(payload);
          },
        );
      },
    );

    // Trigger a committed verified payment event -> realtime Socket.IO + Mailpit email (active session stays valid)
    const syntheticPayment = await prisma.payment.create({
      data: {
        referenceCode: `NLX-E2E-${randomUUID().slice(0, 8)}`,
        userId: recipient.id,
        entityType: PaymentEntityType.ai_report,
        entityId: randomUUID(),
        amountEgp: new Prisma.Decimal('149.00'),
        method: PaymentChannel.bank_card,
        status: PaymentStatus.successful,
      },
    });
    await prisma.auditLog.create({
      data: {
        actorId: recipient.id,
        action: 'payment.confirmed',
        targetType: 'payment',
        targetId: syntheticPayment.id,
      },
    });

    await queueService.pollAndEnqueue(new Date(Date.now() - 60_000));
    const latestNotif = await prisma.notification.findFirstOrThrow({
      where: { userId: recipient.id, type: 'payment.confirmed' },
      orderBy: { createdAt: 'desc' },
    });
    await deliveryService.deliverNotification(latestNotif.id);

    const rtPayload = await receivedPromise;
    expect(rtPayload.notification.type).toBe('payment.confirmed');
    expect(rtPayload.unreadCount).toBeGreaterThanOrEqual(1);
    expect(bystanderEvents).toHaveLength(0);

    // Real local Mailpit email verified
    const payEmail = await readLatestMail(recipient.email, 'Payment confirmed');
    expect(payEmail.Text).toContain('verified and confirmed');

    // Clean up payment fixture
    await prisma.payment.delete({ where: { id: syntheticPayment.id } });

    // Logout bystander -> revoked session receives zero private events
    await request(httpServer)
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${bystander.accessToken}`)
      .send({ refreshToken: bystander.refreshToken })
      .expect(200);

    const bystanderNotif = await prisma.notification.create({
      data: {
        userId: bystander.id,
        category: NotificationCategory.security,
        type: 'security.logout_all',
        dedupKey: `revoked-socket-${randomUUID()}`,
        title: 'Signed out',
        body: 'Sessions signed out.',
      },
    });
    await deliveryService.deliverNotification(bystanderNotif.id);
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(bystanderEvents).toHaveLength(0);
    expect(bystanderSocket.connected).toBe(false);
  }, 15000);
});
