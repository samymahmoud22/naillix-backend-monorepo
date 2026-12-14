import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  DoctorDocumentType,
  DoctorVerificationStatus,
  OAuthProvider,
  UserRole,
  UserStatus,
} from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { RedisService } from '../src/common/redis/redis.service';
import { EICAR_TEST_SIGNATURE } from '../src/common/storage/malware-scanner.port';
import { generateTotpCodeForStep } from '../src/modules/admin/totp.util';
import { PasswordService } from '../src/modules/auth/password.service';
import {
  APPLE_OAUTH_VERIFIER,
  GOOGLE_OAUTH_VERIFIER,
  type IOAuthProviderVerifier,
} from '../src/modules/auth/providers/oauth-verifier.interface';
import { TokenSessionService } from '../src/modules/auth/token-session.service';

jest.setTimeout(60000);

describe('Phase 16 — Security Hardening: Helmet, Admin MFA, OAuth Re-Auth (TASK-04.3) & EICAR Rejection (e2e)', () => {
  let app: INestApplication;
  let httpServer: Server;
  let prisma: PrismaService;
  let redis: RedisService;
  let passwordService: PasswordService;
  let tokenSessionService: TokenSessionService;
  const createdUserIds: string[] = [];

  const runTag = randomUUID().slice(0, 8);
  const validReauthToken = `valid-google-reauth-token-${runTag}`;
  const wrongSubToken = `wrong-subject-google-token-${runTag}`;
  const matchedSub = `google-sub-p16-${runTag}`;

  const mockGoogleVerifier: IOAuthProviderVerifier = {
    isConfigured: () => true,
    verifyIdToken: jest.fn((idToken: string) => {
      if (idToken === validReauthToken) {
        return Promise.resolve({
          provider: OAuthProvider.google,
          subject: matchedSub,
          email: `oauth.p16.${runTag}@naillix.test`,
          emailVerified: true,
        });
      }
      if (idToken === wrongSubToken) {
        return Promise.resolve({
          provider: OAuthProvider.google,
          subject: `google-sub-p16-OTHER-${runTag}`,
          email: 'other@naillix.test',
          emailVerified: true,
        });
      }
      return Promise.reject(new Error('Invalid token'));
    }),
  };

  const mockAppleVerifier: IOAuthProviderVerifier = {
    isConfigured: () => false,
    verifyIdToken: jest.fn(),
  };

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.ARGON2_MEMORY_COST_KIB = '16384';
    process.env.ARGON2_TIME_COST = '2';

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(GOOGLE_OAUTH_VERIFIER)
      .useValue(mockGoogleVerifier)
      .overrideProvider(APPLE_OAUTH_VERIFIER)
      .useValue(mockAppleVerifier)
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    httpServer = app.getHttpServer() as Server;
    prisma = moduleRef.get(PrismaService);
    redis = moduleRef.get(RedisService);
    passwordService = moduleRef.get(PasswordService);
    tokenSessionService = moduleRef.get(TokenSessionService);
  });

  afterAll(async () => {
    try {
      if (createdUserIds.length > 0) {
        await prisma.accountStatusHistory.deleteMany({
          where: { OR: [{ userId: { in: createdUserIds } }, { actorId: { in: createdUserIds } }] },
        });
        await prisma.auditLog.deleteMany({
          where: {
            OR: [{ actorId: { in: createdUserIds } }, { targetId: { in: createdUserIds } }],
          },
        });
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
    } finally {
      await app.close();
    }
  });

  it('1. enforces Helmet security headers, hides x-powered-by, and rejects oversized JSON bodies (>256kb)', async () => {
    const res = await request(httpServer).get('/api/v1/health/live').expect(200);
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('no-referrer');

    const hugePayload = { email: 'a@b.com', password: 'x'.repeat(300 * 1024) };
    await request(httpServer).post('/api/v1/auth/login').send(hugePayload).expect(413);
  });

  it('2. executes full Admin TOTP MFA enrollment, replay rejection, step-up enforcement, single-use recovery code, and disable', async () => {
    const email = `p16.mfa.admin.${randomUUID().slice(0, 8)}@naillix.test`;
    const password = 'AdminMfaStrong#Password2026';
    const passwordHash = await passwordService.hashPassword(password);
    const admin = await prisma.user.create({
      data: {
        email,
        fullName: 'MFA Test Admin',
        role: UserRole.admin,
        status: UserStatus.active,
        passwordHash,
        emailVerifiedAt: new Date(),
      },
    });
    createdUserIds.push(admin.id);
    const superRole = await prisma.adminRole.findUniqueOrThrow({ where: { code: 'super_admin' } });
    await prisma.adminRoleAssignment.create({ data: { userId: admin.id, roleId: superRole.id } });

    const loginRes = await request(httpServer)
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);
    const accessToken = (loginRes.body as { accessToken: string }).accessToken;

    // 1. Enroll
    const enrollRes = await request(httpServer)
      .post('/api/v1/admin/mfa/enroll')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(201);
    const secret = (enrollRes.body as { secret: string; otpauthUri: string }).secret;
    expect(secret.length).toBeGreaterThanOrEqual(16);

    // 2. Confirm with valid TOTP code
    const currentStep = Math.floor(Date.now() / 1000 / 30);
    const validCode = generateTotpCodeForStep(secret, currentStep);
    const confirmRes = await request(httpServer)
      .post('/api/v1/admin/mfa/confirm')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ code: validCode })
      .expect(200);
    const recoveryCodes = (confirmRes.body as { enabled: boolean; recoveryCodes: string[] })
      .recoveryCodes;
    expect(recoveryCodes).toHaveLength(8);

    // 3. Replaying the same TOTP code in the same 30s window is rejected (409)
    await request(httpServer)
      .post('/api/v1/admin/mfa/verify')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ code: validCode })
      .expect(409);

    // 4. Expire the session step-up -> sensitive action (payments CSV export) is blocked (403)
    const sessions = await prisma.refreshToken.findMany({ where: { userId: admin.id } });
    for (const s of sessions) {
      await redis.del(`mfa:verified:${admin.id}:${s.id}`);
    }
    await request(httpServer)
      .get('/api/v1/admin/exports/payments.csv')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(403);

    // 5. Consume one single-use recovery code -> restores step-up -> export succeeds
    const recoveryRes = await request(httpServer)
      .post('/api/v1/admin/mfa/recovery')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ recoveryCode: recoveryCodes[0] })
      .expect(200);
    expect((recoveryRes.body as { remainingRecoveryCodes: number }).remainingRecoveryCodes).toBe(7);

    await request(httpServer)
      .get('/api/v1/admin/exports/payments.csv')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    // 6. Reusing the same recovery code is rejected (401)
    await request(httpServer)
      .post('/api/v1/admin/mfa/recovery')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ recoveryCode: recoveryCodes[0] })
      .expect(401);

    // 7. Disable MFA with current password + active step-up
    await request(httpServer)
      .post('/api/v1/admin/mfa/disable')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ currentPassword: password })
      .expect(200);
  });

  it('3. enforces TASK-04.3 OAuth recent reauthentication for passwordless account deletion & rejects EICAR uploads', async () => {
    // Part A: Passwordless OAuth account deletion
    const oauthUser = await prisma.user.create({
      data: {
        email: `p16.oauth.${randomUUID().slice(0, 8)}@naillix.test`,
        fullName: 'OAuth Only Patient',
        role: UserRole.patient,
        status: UserStatus.active,
        passwordHash: null,
        emailVerifiedAt: new Date(),
      },
    });
    createdUserIds.push(oauthUser.id);
    await prisma.oAuthAccount.create({
      data: {
        userId: oauthUser.id,
        provider: OAuthProvider.google,
        providerUserId: matchedSub,
      },
    });

    const tokens = await tokenSessionService.createSessionAndTokens(
      { id: oauthUser.id, role: oauthUser.role },
      false,
      { ipAddress: '127.0.0.1', userAgent: 'p16-test' },
    );

    // Typed "DELETE" alone is REJECTED (400)
    await request(httpServer)
      .delete('/api/v1/users/me')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .send({ confirmationText: 'DELETE' })
      .expect(400);

    // Mismatched OAuth subject is REJECTED (403)
    await request(httpServer)
      .delete('/api/v1/users/me')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .send({
        reauthProvider: OAuthProvider.google,
        reauthIdToken: wrongSubToken,
      })
      .expect(403);

    // Replaying the same OAuth reauth token is REJECTED (401)
    await request(httpServer)
      .delete('/api/v1/users/me')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .send({
        reauthProvider: OAuthProvider.google,
        reauthIdToken: wrongSubToken,
      })
      .expect(401);

    // Valid matched OAuth reauthentication succeeds (200)
    await request(httpServer)
      .delete('/api/v1/users/me')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .send({
        reauthProvider: OAuthProvider.google,
        reauthIdToken: validReauthToken,
      })
      .expect(200);

    // Part B: Harmless EICAR test signature embedded in synthetic PDF is rejected on doctor doc upload
    const docEmail = `p16.eicar.doc.${randomUUID().slice(0, 8)}@naillix.test`;
    const docPassword = 'DoctorEicar#Strong2026';
    const docHash = await passwordService.hashPassword(docPassword);
    const doctor = await prisma.user.create({
      data: {
        email: docEmail,
        fullName: 'Dr. EICAR Test',
        role: UserRole.doctor,
        status: UserStatus.active,
        passwordHash: docHash,
        emailVerifiedAt: new Date(),
      },
    });
    createdUserIds.push(doctor.id);
    await prisma.doctorProfile.create({
      data: {
        userId: doctor.id,
        specialty: 'Dermatology',
        verificationStatus: DoctorVerificationStatus.pending,
      },
    });

    const docLogin = await request(httpServer)
      .post('/api/v1/auth/login')
      .send({ email: docEmail, password: docPassword })
      .expect(200);
    const docToken = (docLogin.body as { accessToken: string }).accessToken;

    const eicarPdf = Buffer.from(
      `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Comment (${EICAR_TEST_SIGNATURE}) >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`,
      'latin1',
    );

    await request(httpServer)
      .post('/api/v1/doctors/me/documents')
      .set('Authorization', `Bearer ${docToken}`)
      .field('docType', DoctorDocumentType.medical_license)
      .attach('file', eicarPdf, {
        filename: 'eicar-test.pdf',
        contentType: 'application/pdf',
      })
      .expect(400);
  });
});
