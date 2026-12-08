import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { Controller, Get, INestApplication, Param, ParseUUIDPipe } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  AiScanStatus,
  ConsultationStatus,
  ConsultationType,
  DoctorVerificationStatus,
  Prisma,
  PrismaClient,
  SubscriptionStatus,
  UserRole,
  UserStatus,
} from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { RequireActiveSubscription } from '../src/common/decorators/active-subscription.decorator';
import { CurrentUser } from '../src/common/decorators/current-user.decorator';
import { Roles } from '../src/common/decorators/roles.decorator';
import { RequireVerifiedDoctor } from '../src/common/decorators/verified-doctor.decorator';
import type { AuthenticatedUser } from '../src/common/interfaces/authenticated-user.interface';
import { AuthorizationPolicyService } from '../src/common/policies/authorization-policy.service';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { RedisService } from '../src/common/redis/redis.service';
import {
  APPLE_OAUTH_VERIFIER,
  GOOGLE_OAUTH_VERIFIER,
  IOAuthProviderVerifier,
} from '../src/modules/auth/providers/oauth-verifier.interface';
import { TokenSessionService } from '../src/modules/auth/token-session.service';

/**
 * Test-only controller registered solely inside TestingModule to exercise
 * Phase 04 IDOR/BOLA ownership checks, @RequireActiveSubscription, @Roles,
 * and @RequireVerifiedDoctor over real HTTP requests.
 */
@Controller('test-users-rbac')
class TestUsersRbacProbeController {
  constructor(private readonly policy: AuthorizationPolicyService) {}

  @Get('accounts/:userId')
  getAccountById(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('userId', ParseUUIDPipe) targetUserId: string,
  ): { targetUserId: string; accessedBy: string } {
    this.policy.assertSelfOrAdmin(actor, targetUserId, 'user account');
    return { targetUserId, accessedBy: actor.id };
  }

  @Roles(UserRole.doctor)
  @RequireVerifiedDoctor()
  @RequireActiveSubscription('naillix_pro')
  @Get('doctor-practice')
  getDoctorPractice(@CurrentUser() actor: AuthenticatedUser): { doctorId: string } {
    return { doctorId: actor.id };
  }
}

interface MailpitSearchResponse {
  messages?: Array<{ ID: string }>;
}

interface MailpitMessageDetail {
  Text?: string;
}

describe('Phase 04 — Users, RBAC Policies, Preferences & Account Deletion (e2e)', () => {
  let app: INestApplication;
  let httpServer: Server;
  let prisma: PrismaService;
  let redis: RedisService;
  let devDbPrisma: PrismaClient | null = null;
  let devDbUserCountBefore = 0;

  const trackedEmails: string[] = [];
  const createdScanIds: string[] = [];
  const createdConsultationIds: string[] = [];
  const createdSubscriptionIds: string[] = [];
  const createdPlanIds: string[] = [];

  const stubOAuthVerifier: IOAuthProviderVerifier = {
    isConfigured: () => false,
    verifyIdToken: () => Promise.reject(new Error('OAuth not used in Phase 04 E2E')),
  };

  const makeEmail = (prefix: string): string => {
    const email = `${prefix}.${randomUUID().slice(0, 8)}@naillix.test`;
    trackedEmails.push(email);
    return email;
  };

  const readLatestOtpFromMailpit = async (recipientEmail: string): Promise<string> => {
    const searchUrl = `http://localhost:8025/api/v1/search?query=${encodeURIComponent(`to:${recipientEmail}`)}`;
    const searchRes = await fetch(searchUrl);
    expect(searchRes.ok).toBe(true);
    const searchBody = (await searchRes.json()) as MailpitSearchResponse;
    const latestMsg = searchBody.messages?.[0];
    if (!latestMsg) {
      throw new Error(`Expected Mailpit message for ${recipientEmail}`);
    }
    const detailRes = await fetch(`http://localhost:8025/api/v1/message/${latestMsg.ID}`);
    expect(detailRes.ok).toBe(true);
    const detail = (await detailRes.json()) as MailpitMessageDetail;
    const match = detail.Text?.match(/Verification code:\s*(\d{6})/);
    if (!match?.[1]) {
      throw new Error(`Could not find 6-digit OTP in Mailpit email body for ${recipientEmail}`);
    }
    return match[1];
  };

  const registerVerifyAndLogin = async (
    role: 'patient' | 'doctor',
    ip: string,
    password = 'Phase04Pass#2026',
  ): Promise<{
    id: string;
    email: string;
    password: string;
    accessToken: string;
    refreshToken: string;
  }> => {
    const email = makeEmail(`p4.${role}`);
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

    const otp = await readLatestOtpFromMailpit(email);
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
      password,
      accessToken: body.accessToken,
      refreshToken: body.refreshToken,
    };
  };

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.ARGON2_MEMORY_COST_KIB = '16384';
    process.env.ARGON2_TIME_COST = '2';

    if (!process.env.JWT_ACCESS_SECRET || process.env.JWT_ACCESS_SECRET.length < 32) {
      process.env.JWT_ACCESS_SECRET = `synthetic_p4_access_secret_${randomUUID()}`;
    }
    if (!process.env.JWT_REFRESH_SECRET || process.env.JWT_REFRESH_SECRET.length < 32) {
      process.env.JWT_REFRESH_SECRET = `synthetic_p4_refresh_secret_${randomUUID()}`;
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
      controllers: [TestUsersRbacProbeController],
    })
      .overrideProvider(GOOGLE_OAUTH_VERIFIER)
      .useValue(stubOAuthVerifier)
      .overrideProvider(APPLE_OAUTH_VERIFIER)
      .useValue(stubOAuthVerifier)
      .compile();

    app = moduleFixture.createNestApplication({ bufferLogs: true });
    configureApp(app);
    await app.init();

    httpServer = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
    redis = app.get(RedisService);
    await redis.clearTestRateLimitKeys();
  });

  afterAll(async () => {
    if (createdConsultationIds.length > 0) {
      await prisma.consultation.deleteMany({ where: { id: { in: createdConsultationIds } } });
    }
    if (createdScanIds.length > 0) {
      await prisma.nailScan.deleteMany({ where: { id: { in: createdScanIds } } });
    }
    if (createdSubscriptionIds.length > 0) {
      await prisma.subscription.deleteMany({ where: { id: { in: createdSubscriptionIds } } });
    }
    if (createdPlanIds.length > 0) {
      await prisma.plan.deleteMany({ where: { id: { in: createdPlanIds } } });
    }
    if (trackedEmails.length > 0) {
      await prisma.user.deleteMany({ where: { email: { in: trackedEmails } } });
    }
    // Also clean anonymized deleted users created during E2E
    await prisma.user.deleteMany({
      where: {
        email: { endsWith: '@anonymized.naillix.local' },
      },
    });

    if (devDbPrisma) {
      const devDbUserCountAfter = await devDbPrisma.user.count();
      expect(devDbUserCountAfter).toBe(devDbUserCountBefore);
      await devDbPrisma.$disconnect();
    }

    await redis.clearTestRateLimitKeys();
    await app.close();
  });

  it('1. retrieves authenticated user via GET /auth/me, updates allowed profile/avatar/preferences, and excludes sensitive fields', async () => {
    const patient = await registerVerifyAndLogin('patient', '10.20.1.1');

    // Unauthenticated access rejected (401)
    await request(httpServer).patch('/api/v1/users/me').send({ fullName: 'Anon' }).expect(401);

    // Retrieve current user via existing GET /auth/me
    const meRes = await request(httpServer)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .expect(200);

    expect(meRes.body).toMatchObject({
      id: patient.id,
      email: patient.email,
      role: 'patient',
      phone: null,
      avatarUrl: null,
    });
    expect(JSON.stringify(meRes.body)).not.toContain('passwordHash');

    // Update permitted personal fields
    const patchRes = await request(httpServer)
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .send({
        fullName: 'Updated Synthetic Name',
        phone: '+201001234567',
        locale: 'ar',
        timezone: 'Africa/Cairo',
      })
      .expect(200);

    expect(patchRes.body).toMatchObject({
      id: patient.id,
      fullName: 'Updated Synthetic Name',
      phone: '+201001234567',
      locale: 'ar',
      timezone: 'Africa/Cairo',
    });
    expect(JSON.stringify(patchRes.body)).not.toContain('passwordHash');

    // Update avatar metadata via deferred storage port
    const avatarRes = await request(httpServer)
      .patch('/api/v1/users/me/avatar')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .send({
        storageKey: `avatars/${patient.id}/avatar.jpg`,
        mimeType: 'image/jpeg',
        fileSizeBytes: 120_000,
      })
      .expect(200);

    expect((avatarRes.body as { avatarUrl: string }).avatarUrl).toBe(
      `avatars/${patient.id}/avatar.jpg`,
    );

    // Invalid avatar key (cross-user or traversal) -> 400
    await request(httpServer)
      .patch('/api/v1/users/me/avatar')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .send({
        storageKey: 'avatars/someone-else/avatar.jpg',
        mimeType: 'image/jpeg',
        fileSizeBytes: 120_000,
      })
      .expect(400);

    // Invalid IANA timezone -> 400
    await request(httpServer)
      .patch('/api/v1/users/me/preferences')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .send({ timezone: 'Mars/Olympus_Mons' })
      .expect(400);
  });

  it('2. blocks mass assignment, unauthorized role modification, privilege escalation, and cross-user IDOR/BOLA', async () => {
    const patientA = await registerVerifyAndLogin('patient', '10.20.2.1');
    const patientB = await registerVerifyAndLogin('patient', '10.20.2.2');

    // Mass assignment / role escalation attempts -> 400
    const forbiddenPayloads: Array<Record<string, unknown>> = [
      { role: 'admin' },
      { role: 'doctor' },
      { status: 'suspended' },
      { email: 'hijacked@naillix.test' },
      { passwordHash: 'injected' },
      { emailVerifiedAt: '2026-01-01T00:00:00.000Z' },
      { id: patientB.id },
    ];

    for (const payload of forbiddenPayloads) {
      await request(httpServer)
        .patch('/api/v1/users/me')
        .set('Authorization', `Bearer ${patientA.accessToken}`)
        .send(payload)
        .expect(400);
    }

    // Confirm role & email remained intact in DB
    const dbA = await prisma.user.findUniqueOrThrow({ where: { id: patientA.id } });
    expect(dbA.role).toBe(UserRole.patient);
    expect(dbA.email).toBe(patientA.email);

    // Horizontal BOLA/IDOR check: Patient A can access own probe, blocked from Patient B -> 403
    await request(httpServer)
      .get(`/api/v1/test-users-rbac/accounts/${patientA.id}`)
      .set('Authorization', `Bearer ${patientA.accessToken}`)
      .expect(200);

    await request(httpServer)
      .get(`/api/v1/test-users-rbac/accounts/${patientB.id}`)
      .set('Authorization', `Bearer ${patientA.accessToken}`)
      .expect(403);

    // Admin account CAN access Patient B via assertSelfOrAdmin -> 200
    const adminEmail = makeEmail('p4.admin');
    const adminUser = await prisma.user.create({
      data: {
        email: adminEmail,
        role: UserRole.admin,
        fullName: 'Synthetic Admin',
        status: UserStatus.active,
        emailVerifiedAt: new Date(),
      },
    });
    const tokenSessionService = app.get(TokenSessionService);
    const adminTokens = await tokenSessionService.createSessionAndTokens(
      { id: adminUser.id, role: UserRole.admin },
      false,
      { ipAddress: '10.20.2.99' },
    );

    const adminRes = await request(httpServer)
      .get(`/api/v1/test-users-rbac/accounts/${patientB.id}`)
      .set('Authorization', `Bearer ${adminTokens.accessToken}`)
      .expect(200);
    expect(adminRes.body).toMatchObject({
      targetUserId: patientB.id,
      accessedBy: adminUser.id,
    });
  });

  it('3. enforces verified-doctor and active-subscription guards, notification role boundaries, and concurrent profile updates', async () => {
    const patient = await registerVerifyAndLogin('patient', '10.20.3.1');
    const doctor = await registerVerifyAndLogin('doctor', '10.20.3.2');

    // Patient blocked from doctor-practice -> 403
    await request(httpServer)
      .get('/api/v1/test-users-rbac/doctor-practice')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .expect(403);

    // Pending doctor without subscription blocked -> 403
    await request(httpServer)
      .get('/api/v1/test-users-rbac/doctor-practice')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .expect(403);

    // Verify doctor in DB -> still blocked (403 SUBSCRIPTION_REQUIRED) without Naillix Pro!
    await prisma.doctorProfile.update({
      where: { userId: doctor.id },
      data: { verificationStatus: DoctorVerificationStatus.verified, verifiedAt: new Date() },
    });

    const missingSubRes = await request(httpServer)
      .get('/api/v1/test-users-rbac/doctor-practice')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .expect(403);
    expect((missingSubRes.body as { errorCode?: string }).errorCode).toBe('SUBSCRIPTION_REQUIRED');

    // Grant active Naillix Pro subscription -> now allowed (200)
    const proPlan = await prisma.plan.create({
      data: {
        code: `naillix_pro_test_${randomUUID().slice(0, 8)}`,
        nameEn: 'Test Pro',
        nameAr: 'اختبار',
        targetRole: UserRole.doctor,
        billingInterval: 'monthly',
        priceEgp: new Prisma.Decimal('0.00'),
        isPriceConfirmed: false,
      },
    });
    createdPlanIds.push(proPlan.id);

    const sub = await prisma.subscription.create({
      data: {
        userId: doctor.id,
        planId: proPlan.id,
        planCode: proPlan.code,
        status: SubscriptionStatus.active,
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(Date.now() + 86_400_000),
      },
    });
    createdSubscriptionIds.push(sub.id);

    await request(httpServer)
      .get('/api/v1/test-users-rbac/doctor-practice')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .expect(200);

    // Notification preferences: patient cannot modify doctor/admin flags -> 403
    await request(httpServer)
      .put('/api/v1/users/me/notification-preferences')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .send({ consultationRequests: false })
      .expect(403);

    await request(httpServer)
      .put('/api/v1/users/me/notification-preferences')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .send({ adminAlerts: { failedPayments: false } })
      .expect(403);

    // Patient can update patient preferences; securityAndPaymentAlerts stays true
    const prefRes = await request(httpServer)
      .put('/api/v1/users/me/notification-preferences')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .send({ appointmentReminders: false, scanResults: true })
      .expect(200);
    expect(prefRes.body).toMatchObject({
      securityAndPaymentAlerts: true,
      appointmentReminders: false,
      scanResults: true,
    });

    // Doctor can update doctor notification preferences
    const docPrefRes = await request(httpServer)
      .put('/api/v1/users/me/notification-preferences')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .send({ consultationRequests: false, settlementUpdates: true })
      .expect(200);
    expect(docPrefRes.body).toMatchObject({
      securityAndPaymentAlerts: true,
      consultationRequests: false,
      settlementUpdates: true,
    });

    // Concurrent account updates on same user succeed cleanly
    const concurrentUpdates = await Promise.all([
      request(httpServer)
        .patch('/api/v1/users/me')
        .set('Authorization', `Bearer ${patient.accessToken}`)
        .send({ fullName: 'Concurrent Name A' }),
      request(httpServer)
        .patch('/api/v1/users/me/preferences')
        .set('Authorization', `Bearer ${patient.accessToken}`)
        .send({ locale: 'fr' }),
    ]);
    expect(concurrentUpdates[0].status).toBe(200);
    expect(concurrentUpdates[1].status).toBe(200);
  });

  it('4. enforces password-confirmed account deletion, blocks active bookings, anonymizes PII, preserves clinical FK ledgers, and revokes all sessions', async () => {
    const patient = await registerVerifyAndLogin('patient', '10.20.4.1');
    const doctor = await registerVerifyAndLogin('doctor', '10.20.4.2');

    // Create a linked nail_scan + scheduled consultation to test active consultation block & FK preservation
    const scan = await prisma.nailScan.create({
      data: {
        patientId: patient.id,
        aiStatus: AiScanStatus.monitor,
        aiConfidence: new Prisma.Decimal('85.00'),
      },
    });
    createdScanIds.push(scan.id);

    const consultation = await prisma.consultation.create({
      data: {
        patientId: patient.id,
        doctorId: doctor.id,
        scanId: scan.id,
        type: ConsultationType.video,
        status: ConsultationStatus.scheduled,
        scheduledAt: new Date('2027-06-01T12:00:00.000Z'),
        durationMin: 30,
        feeEgp: new Prisma.Decimal('250.00'),
      },
    });
    createdConsultationIds.push(consultation.id);

    // Wrong password -> 401
    await request(httpServer)
      .delete('/api/v1/users/me')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .send({ currentPassword: 'WrongPassword#999' })
      .expect(401);

    // Missing password -> 400
    await request(httpServer)
      .delete('/api/v1/users/me')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .send({})
      .expect(400);

    // Right password while scheduled consultation exists -> 409 ACTIVE_CONSULTATIONS_EXIST
    const conflictRes = await request(httpServer)
      .delete('/api/v1/users/me')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .send({ currentPassword: patient.password })
      .expect(409);
    expect((conflictRes.body as { errorCode?: string }).errorCode).toBe(
      'ACTIVE_CONSULTATIONS_EXIST',
    );

    // Mark consultation completed -> now permanent deletion succeeds (200)
    await prisma.consultation.update({
      where: { id: consultation.id },
      data: { status: ConsultationStatus.completed },
    });

    const deleteRes = await request(httpServer)
      .delete('/api/v1/users/me')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .send({ currentPassword: patient.password })
      .expect(200);
    expect((deleteRes.body as { deletedAt: string }).deletedAt).toBeDefined();

    // Verify PII anonymized while clinical scan & consultation rows remain intact!
    const deletedUser = await prisma.user.findUniqueOrThrow({ where: { id: patient.id } });
    expect(deletedUser.status).toBe(UserStatus.deleted);
    expect(deletedUser.deletedAt).not.toBeNull();
    expect(deletedUser.email).toBe(`deleted_${patient.id}@anonymized.naillix.local`);
    expect(deletedUser.fullName).toBe('Deleted User');
    expect(deletedUser.passwordHash).toBeNull();
    expect(deletedUser.phone).toBeNull();
    expect(deletedUser.avatarUrl).toBeNull();

    const preservedScan = await prisma.nailScan.findUnique({ where: { id: scan.id } });
    expect(preservedScan?.patientId).toBe(patient.id);

    // Existing accessToken, refreshToken, and login are ALL immediately rejected!
    await request(httpServer)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .expect(401);

    await request(httpServer)
      .post('/api/v1/auth/refresh')
      .set('X-Forwarded-For', '10.20.4.1')
      .send({ refreshToken: patient.refreshToken })
      .expect(401);

    await request(httpServer)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '10.20.4.1')
      .send({ email: patient.email, password: patient.password })
      .expect(401);

    // Verify audit_logs entry written
    const auditEntry = await prisma.auditLog.findFirst({
      where: {
        actorId: patient.id,
        action: 'users.account_deleted',
      },
    });
    expect(auditEntry).not.toBeNull();
  });

  it('5. blocks suspended user accounts immediately across protected users endpoints', async () => {
    const patient = await registerVerifyAndLogin('patient', '10.20.5.1');

    await prisma.user.update({
      where: { id: patient.id },
      data: { status: UserStatus.suspended },
    });

    await request(httpServer)
      .patch('/api/v1/users/me')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .send({ fullName: 'Should Be Blocked' })
      .expect(403);

    await request(httpServer)
      .get('/api/v1/users/me/notification-preferences')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .expect(403);
  });
});
