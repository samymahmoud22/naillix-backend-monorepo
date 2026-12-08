import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { Controller, Get, INestApplication, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import {
  DoctorVerificationStatus,
  OAuthProvider,
  OtpPurpose,
  PrismaClient,
  UserRole,
  UserStatus,
} from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import type { EnvConfig } from '../src/common/config/env.validation';
import { CurrentUser } from '../src/common/decorators/current-user.decorator';
import { Roles } from '../src/common/decorators/roles.decorator';
import { RequireVerifiedDoctor } from '../src/common/decorators/verified-doctor.decorator';
import type { AuthenticatedUser } from '../src/common/interfaces/authenticated-user.interface';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { RedisService } from '../src/common/redis/redis.service';
import {
  APPLE_OAUTH_VERIFIER,
  GOOGLE_OAUTH_VERIFIER,
  IOAuthProviderVerifier,
  VerifiedOAuthIdentity,
} from '../src/modules/auth/providers/oauth-verifier.interface';

/**
 * Synthetic test-only controller registered solely inside TestingModule
 * to validate deny-by-default authorization, @Roles, and @RequireVerifiedDoctor
 * without adding unconfirmed business routes to production code.
 */
@Controller('test-rbac')
class TestRbacProbeController {
  @Get('default-protected')
  getDefaultProtected(@CurrentUser() user: AuthenticatedUser): { userId: string; role: UserRole } {
    return { userId: user.id, role: user.role };
  }

  @Roles(UserRole.admin)
  @Get('admin-only')
  getAdminOnly(@CurrentUser() user: AuthenticatedUser): { adminId: string } {
    return { adminId: user.id };
  }

  @Roles(UserRole.doctor)
  @RequireVerifiedDoctor()
  @Get('verified-doctor-only')
  getVerifiedDoctorOnly(@CurrentUser() user: AuthenticatedUser): { doctorId: string } {
    return { doctorId: user.id };
  }
}

interface MailpitSearchResponse {
  messages?: Array<{ ID: string; Created: string; Subject: string }>;
}

interface MailpitMessageDetail {
  Text?: string;
}

describe('Phase 03 — Authentication, Sessions, OTP, OAuth & RBAC (e2e)', () => {
  let app: INestApplication;
  let httpServer: Server;
  let prisma: PrismaService;
  let redis: RedisService;
  let jwtService: JwtService;
  let configService: ConfigService<EnvConfig, true>;
  let devDbPrisma: PrismaClient | null = null;
  let devDbUserCountBefore = 0;

  const mockGoogleVerify = jest.fn<Promise<VerifiedOAuthIdentity>, [string, string | undefined]>();
  const mockAppleVerify = jest.fn<Promise<VerifiedOAuthIdentity>, [string, string | undefined]>();

  const mockGoogleVerifier: IOAuthProviderVerifier = {
    isConfigured: () => true,
    verifyIdToken: (token, nonce) => mockGoogleVerify(token, nonce),
  };

  const mockAppleVerifier: IOAuthProviderVerifier = {
    isConfigured: () => true,
    verifyIdToken: (token, nonce) => mockAppleVerify(token, nonce),
  };

  const trackedEmails: string[] = [];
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

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.ARGON2_MEMORY_COST_KIB = '16384';
    process.env.ARGON2_TIME_COST = '2';

    if (!process.env.JWT_ACCESS_SECRET || process.env.JWT_ACCESS_SECRET.length < 32) {
      process.env.JWT_ACCESS_SECRET = `synthetic_e2e_access_secret_${randomUUID()}`;
    }
    if (!process.env.JWT_REFRESH_SECRET || process.env.JWT_REFRESH_SECRET.length < 32) {
      process.env.JWT_REFRESH_SECRET = `synthetic_e2e_refresh_secret_${randomUUID()}`;
    }

    // Record dev DB user count before tests to prove isolated test DB never touches dev DB
    if (process.env.DATABASE_URL && process.env.TEST_DATABASE_URL) {
      devDbPrisma = new PrismaClient({
        datasources: { db: { url: process.env.DATABASE_URL } },
      });
      await devDbPrisma.$connect();
      devDbUserCountBefore = await devDbPrisma.user.count();
    }

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [TestRbacProbeController],
    })
      .overrideProvider(GOOGLE_OAUTH_VERIFIER)
      .useValue(mockGoogleVerifier)
      .overrideProvider(APPLE_OAUTH_VERIFIER)
      .useValue(mockAppleVerifier)
      .compile();

    app = moduleFixture.createNestApplication({ bufferLogs: true });
    configureApp(app);
    await app.init();

    httpServer = app.getHttpServer() as Server;
    prisma = app.get(PrismaService);
    redis = app.get(RedisService);
    await redis.clearTestRateLimitKeys();
    jwtService = app.get(JwtService);
    configService = app.get<ConfigService<EnvConfig, true>>(ConfigService);
  });

  afterAll(async () => {
    if (trackedEmails.length > 0) {
      await prisma.user.deleteMany({
        where: { email: { in: trackedEmails } },
      });
    }

    if (devDbPrisma) {
      const devDbUserCountAfter = await devDbPrisma.user.count();
      expect(devDbUserCountAfter).toBe(devDbUserCountBefore);
      await devDbPrisma.$disconnect();
    }

    await redis.clearTestRateLimitKeys();
    await app.close();
  });

  beforeEach(() => {
    mockGoogleVerify.mockReset();
    mockAppleVerify.mockReset();
  });

  it('1. validates registration inputs, blocks admin role escalation, hashes password with Argon2id, and prevents duplicate email', async () => {
    // 1a. Admin privilege escalation attempt via public registration -> 400
    await request(httpServer)
      .post('/api/v1/auth/register')
      .send({
        email: makeEmail('admin.escalate'),
        password: 'ValidPass#2026',
        confirmPassword: 'ValidPass#2026',
        fullName: 'Escalation Attacker',
        role: 'admin',
        acceptTerms: true,
      })
      .expect(400);

    // 1b. Invalid email & weak password -> 400
    await request(httpServer)
      .post('/api/v1/auth/register')
      .send({
        email: 'not-an-email',
        password: 'weak',
        confirmPassword: 'weak',
        fullName: 'Bad Input',
        role: 'patient',
        acceptTerms: true,
      })
      .expect(400);

    // 1c. Successful patient registration
    const patientEmail = makeEmail('patient.reg');
    const regRes = await request(httpServer)
      .post('/api/v1/auth/register')
      .send({
        email: patientEmail,
        password: 'StrongPass#2026',
        confirmPassword: 'StrongPass#2026',
        fullName: 'Synthetic Patient One',
        role: 'patient',
        acceptTerms: true,
      })
      .expect(201);

    // Response must NEVER expose OTP or passwordHash
    expect(JSON.stringify(regRes.body)).not.toContain('passwordHash');
    expect(regRes.body).toMatchObject({
      verificationRequired: true,
      user: {
        email: patientEmail,
        role: 'patient',
        emailVerified: false,
      },
    });

    // Verify Argon2id hash in isolated test database
    const dbUser = await prisma.user.findUniqueOrThrow({ where: { email: patientEmail } });
    expect(dbUser.passwordHash?.startsWith('$argon2id$')).toBe(true);

    // 1d. Duplicate email registration -> 409 Conflict
    await request(httpServer)
      .post('/api/v1/auth/register')
      .send({
        email: patientEmail,
        password: 'AnotherPass#2026',
        confirmPassword: 'AnotherPass#2026',
        fullName: 'Duplicate Attempt',
        role: 'patient',
        acceptTerms: true,
      })
      .expect(409);
  });

  it('2. blocks unverified login, enforces OTP cooldown/incorrect/expired/replay rules via Mailpit, and verifies email', async () => {
    const email = makeEmail('otp.flow');
    const password = 'OtpUserPass#2026';

    await request(httpServer)
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', '10.10.1.1')
      .send({
        email,
        password,
        confirmPassword: password,
        fullName: 'OTP Test Patient',
        role: 'patient',
        acceptTerms: true,
      })
      .expect(201);

    // Unverified login attempt -> 403 EMAIL_NOT_VERIFIED
    const unverifiedLogin = await request(httpServer)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '10.10.1.1')
      .send({ email, password })
      .expect(403);
    expect((unverifiedLogin.body as { errorCode?: string }).errorCode).toBe('EMAIL_NOT_VERIFIED');

    // Immediate OTP resend within 60s cooldown -> 429 Too Many Requests
    await request(httpServer)
      .post('/api/v1/auth/resend-otp')
      .set('X-Forwarded-For', '10.10.1.1')
      .send({ email, purpose: 'email_verify' })
      .expect(429);

    // Read real 6-digit OTP delivered to Mailpit
    const otpCode = await readLatestOtpFromMailpit(email);

    // Wrong OTP -> 400 and increments attempts
    const wrongCode = otpCode === '000000' ? '999999' : '000000';
    await request(httpServer)
      .post('/api/v1/auth/verify-email')
      .set('X-Forwarded-For', '10.10.1.1')
      .send({ email, code: wrongCode })
      .expect(400);

    // Force-expire the OTP in DB -> 400
    const latestRecord = await prisma.otpCode.findFirstOrThrow({
      where: { email, purpose: OtpPurpose.email_verify },
      orderBy: { createdAt: 'desc' },
    });
    const originalExpiry = latestRecord.expiresAt;
    await prisma.otpCode.update({
      where: { id: latestRecord.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    await request(httpServer)
      .post('/api/v1/auth/verify-email')
      .set('X-Forwarded-For', '10.10.1.1')
      .send({ email, code: otpCode })
      .expect(400);

    // Restore expiry -> valid verification succeeds (200)
    await prisma.otpCode.update({
      where: { id: latestRecord.id },
      data: { expiresAt: originalExpiry },
    });

    await request(httpServer)
      .post('/api/v1/auth/verify-email')
      .set('X-Forwarded-For', '10.10.1.1')
      .send({ email, code: otpCode })
      .expect(200);

    // OTP replay attempt with same valid code -> 400
    await request(httpServer)
      .post('/api/v1/auth/verify-email')
      .set('X-Forwarded-For', '10.10.1.1')
      .send({ email, code: otpCode })
      .expect(400);
  });

  it('3. enforces generic login errors, brute-force lockout, minimal JWT claims, and invalid/expired JWT rejection', async () => {
    const email = makeEmail('login.sec');
    const password = 'LoginPass#2026';
    const ip = '10.10.2.1';

    await request(httpServer)
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', ip)
      .send({
        email,
        password,
        confirmPassword: password,
        fullName: 'Login Security Patient',
        role: 'patient',
        acceptTerms: true,
      })
      .expect(201);

    const otp = await readLatestOtpFromMailpit(email);
    await request(httpServer)
      .post('/api/v1/auth/verify-email')
      .set('X-Forwarded-For', ip)
      .send({ email, code: otp })
      .expect(200);

    // Nonexistent account -> generic 401 message identical to wrong password
    const nonExistentRes = await request(httpServer)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '10.10.2.2')
      .send({ email: makeEmail('nobody'), password: 'WrongPassword#1' })
      .expect(401);

    const wrongPassRes = await request(httpServer)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '10.10.2.3')
      .send({ email, password: 'WrongPassword#1' })
      .expect(401);

    expect((nonExistentRes.body as { message: string }).message).toBe(
      (wrongPassRes.body as { message: string }).message,
    );

    // Trigger brute-force lockout after reaching max failed attempts (5 total for this email)
    for (let i = 0; i < 4; i++) {
      await request(httpServer)
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', `10.10.2.${10 + i}`)
        .send({ email, password: 'WrongPassword#1' })
        .expect(401);
    }

    // 6th attempt (even with right password!) is blocked by temporary lockout -> 429
    await request(httpServer)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '10.10.2.99')
      .send({ email, password })
      .expect(429);

    // Clear lockout key in Redis to continue testing successful login & JWT claims
    await redis.del(`auth:login_fail:email:${email}`);

    const loginRes = await request(httpServer)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', ip)
      .send({ email, password, rememberMe: true })
      .expect(200);

    const body = loginRes.body as {
      accessToken: string;
      refreshToken: string;
      user: { id: string };
    };
    expect(body.accessToken).toBeDefined();
    expect(body.refreshToken).toBeDefined();

    // Inspect decoded JWT payload: strictly minimal claims, ZERO medical or PII fields
    const decodedPayload = JSON.parse(
      Buffer.from(body.accessToken.split('.')[1], 'base64url').toString('utf8'),
    ) as Record<string, unknown>;

    expect(Object.keys(decodedPayload).sort()).toEqual(
      ['aud', 'exp', 'iat', 'iss', 'jti', 'role', 'sid', 'sub'].sort(),
    );
    expect(decodedPayload.email).toBeUndefined();
    expect(decodedPayload.fullName).toBeUndefined();

    // Expired JWT -> 401
    const secret = configService.get('JWT_ACCESS_SECRET', { infer: true })!;
    const expiredJwt = await jwtService.signAsync(
      {
        sub: body.user.id,
        role: 'patient',
        sid: decodedPayload.sid,
        jti: randomUUID(),
      },
      {
        secret,
        algorithm: 'HS256',
        expiresIn: -10,
        issuer: configService.get('JWT_ISSUER', { infer: true }),
        audience: configService.get('JWT_AUDIENCE', { infer: true }),
      },
    );

    await request(httpServer)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${expiredJwt}`)
      .expect(401);

    // Wrong audience JWT -> 401
    const wrongAudJwt = await jwtService.signAsync(
      {
        sub: body.user.id,
        role: 'patient',
        sid: decodedPayload.sid,
        jti: randomUUID(),
      },
      {
        secret,
        algorithm: 'HS256',
        expiresIn: 900,
        issuer: configService.get('JWT_ISSUER', { infer: true }),
        audience: 'wrong-audience',
      },
    );

    await request(httpServer)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${wrongAudJwt}`)
      .expect(401);
  });

  it('4. executes transaction-safe refresh rotation, reuse detection family invalidation, and concurrent refresh protection', async () => {
    const email = makeEmail('refresh.rot');
    const password = 'RefreshPass#2026';
    const ip = '10.10.3.1';

    await request(httpServer)
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', ip)
      .send({
        email,
        password,
        confirmPassword: password,
        fullName: 'Refresh Rotation User',
        role: 'patient',
        acceptTerms: true,
      })
      .expect(201);

    const otp = await readLatestOtpFromMailpit(email);
    await request(httpServer)
      .post('/api/v1/auth/verify-email')
      .set('X-Forwarded-For', ip)
      .send({ email, code: otp })
      .expect(200);

    // 4a. Sequential rotation + stolen token reuse detection
    const login1 = await request(httpServer)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', ip)
      .send({ email, password })
      .expect(200);

    const rt1 = (login1.body as { refreshToken: string }).refreshToken;

    const rotated1 = await request(httpServer)
      .post('/api/v1/auth/refresh')
      .set('X-Forwarded-For', ip)
      .send({ refreshToken: rt1 })
      .expect(200);

    const rt2 = (rotated1.body as { refreshToken: string }).refreshToken;
    const at2 = (rotated1.body as { accessToken: string }).accessToken;
    expect(rt2).not.toBe(rt1);

    // Presenting already-rotated rt1 triggers reuse detection & revokes the ENTIRE session family!
    await request(httpServer)
      .post('/api/v1/auth/refresh')
      .set('X-Forwarded-For', ip)
      .send({ refreshToken: rt1 })
      .expect(401);

    // Verify rt2 AND at2 from that family are now BOTH invalidated!
    await request(httpServer)
      .post('/api/v1/auth/refresh')
      .set('X-Forwarded-For', ip)
      .send({ refreshToken: rt2 })
      .expect(401);

    await request(httpServer)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${at2}`)
      .expect(401);

    // 4b. Concurrent refresh requests with the same token
    const login2 = await request(httpServer)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', ip)
      .send({ email, password })
      .expect(200);

    const contestedRt = (login2.body as { refreshToken: string }).refreshToken;

    const parallelResponses = await Promise.all(
      Array.from({ length: 4 }, (_, idx) =>
        request(httpServer)
          .post('/api/v1/auth/refresh')
          .set('X-Forwarded-For', `10.10.3.${20 + idx}`)
          .send({ refreshToken: contestedRt }),
      ),
    );

    const statusCodes = parallelResponses.map((r) => r.status);
    // Zero 500 internal errors; row-level FOR UPDATE serializes so at most 1 rotates (200) and duplicates get 401
    expect(statusCodes.every((s) => s === 200 || s === 401)).toBe(true);
    expect(statusCodes.filter((s) => s === 200).length).toBeLessThanOrEqual(1);
  });

  it('5. supports password reset, password history enforcement, session listing/revocation, logout, and logout-all', async () => {
    const email = makeEmail('pw.sessions');
    const passV1 = 'InitialPass#2026';
    const passV2 = 'SecondPass#2027';
    const passV3 = 'ThirdPass#2028';
    const ip = '10.10.4.1';

    await request(httpServer)
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', ip)
      .send({
        email,
        password: passV1,
        confirmPassword: passV1,
        fullName: 'Password Lifecycle User',
        role: 'patient',
        acceptTerms: true,
      })
      .expect(201);

    const verifyOtp = await readLatestOtpFromMailpit(email);
    await request(httpServer)
      .post('/api/v1/auth/verify-email')
      .set('X-Forwarded-For', ip)
      .send({ email, code: verifyOtp })
      .expect(200);

    // Log in on Device A and Device B
    const deviceA = await request(httpServer)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', ip)
      .set('User-Agent', 'SyntheticDeviceA/1.0')
      .send({ email, password: passV1 })
      .expect(200);

    const deviceB = await request(httpServer)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', ip)
      .set('User-Agent', 'SyntheticDeviceB/1.0')
      .send({ email, password: passV1 })
      .expect(200);

    const tokenA = (deviceA.body as { accessToken: string }).accessToken;
    const tokenB = (deviceB.body as { accessToken: string }).accessToken;

    // List active sessions -> 2 sessions
    const sessionsRes = await request(httpServer)
      .get('/api/v1/auth/sessions')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    const sessions = sessionsRes.body as Array<{ id: string; isCurrent: boolean }>;
    expect(sessions).toHaveLength(2);
    const deviceBSession = sessions.find((s) => !s.isCurrent)!;

    // Revoke Device B session specifically -> Device B token immediately returns 401!
    await request(httpServer)
      .delete(`/api/v1/auth/sessions/${deviceBSession.id}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    await request(httpServer)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(401);

    // Change password on Device A: reusing passV1 fails (400); passV2 succeeds and revokes Device A session
    await request(httpServer)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Forwarded-For', ip)
      .send({
        currentPassword: passV1,
        newPassword: passV1,
        confirmPassword: passV1,
      })
      .expect(400);

    await request(httpServer)
      .post('/api/v1/auth/change-password')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('X-Forwarded-For', ip)
      .send({
        currentPassword: passV1,
        newPassword: passV2,
        confirmPassword: passV2,
      })
      .expect(200);

    // Old tokenA is immediately invalidated after password change
    await request(httpServer)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(401);

    // Forgot password -> Mailpit OTP -> verify-reset-otp -> reset-password
    await request(httpServer)
      .post('/api/v1/auth/forgot-password')
      .set('X-Forwarded-For', ip)
      .send({ email })
      .expect(200);

    const resetOtp = await readLatestOtpFromMailpit(email);
    const verifyResetRes = await request(httpServer)
      .post('/api/v1/auth/verify-reset-otp')
      .set('X-Forwarded-For', ip)
      .send({ email, code: resetOtp })
      .expect(200);

    const resetToken = (verifyResetRes.body as { resetToken: string }).resetToken;

    // Attempting to reset back to passV1 (historical password!) fails due to password_history!
    // Note: resetToken is single-use via GETDEL, so let's re-issue a fresh reset OTP after testing history rejection
    await request(httpServer)
      .post('/api/v1/auth/reset-password')
      .set('X-Forwarded-For', ip)
      .send({
        resetToken,
        newPassword: passV1,
        confirmPassword: passV1,
      })
      .expect(400);

    // Clear cooldown key in Redis to request a second reset code without waiting 60s
    await redis.del(`auth:otp:cooldown:${OtpPurpose.password_reset}:${email}`);

    await request(httpServer)
      .post('/api/v1/auth/forgot-password')
      .set('X-Forwarded-For', ip)
      .send({ email })
      .expect(200);

    const resetOtp2 = await readLatestOtpFromMailpit(email);
    await request(httpServer)
      .post('/api/v1/auth/reset-password')
      .set('X-Forwarded-For', ip)
      .send({
        email,
        code: resetOtp2,
        newPassword: passV3,
        confirmPassword: passV3,
      })
      .expect(200);

    // Sign in with passV3 on two devices, test single logout & logout-all
    const loginC = await request(httpServer)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', ip)
      .send({ email, password: passV3 })
      .expect(200);
    const loginD = await request(httpServer)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', ip)
      .send({ email, password: passV3 })
      .expect(200);
    const loginE = await request(httpServer)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', ip)
      .send({ email, password: passV3 })
      .expect(200);

    const tokenC = (loginC.body as { accessToken: string }).accessToken;
    const tokenD = (loginD.body as { accessToken: string }).accessToken;
    const tokenE = (loginE.body as { accessToken: string }).accessToken;

    // Single logout revokes C while D stays valid
    await request(httpServer)
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${tokenC}`)
      .send({})
      .expect(200);

    await request(httpServer)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tokenC}`)
      .expect(401);

    await request(httpServer)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tokenD}`)
      .expect(200);

    // Logout from all devices on D revokes BOTH D and E immediately!
    await request(httpServer)
      .post('/api/v1/auth/logout-all')
      .set('Authorization', `Bearer ${tokenD}`)
      .send({})
      .expect(200);

    await request(httpServer)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tokenD}`)
      .expect(401);

    await request(httpServer)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${tokenE}`)
      .expect(401);
  });

  it('6. enforces deny-by-default authorization, RBAC roles, unverified doctor restrictions, and suspended account blocks', async () => {
    const ip = '10.10.5.1';

    // 6a. Guest hitting default-protected route -> 401 Unauthorized (deny-by-default)
    await request(httpServer).get('/api/v1/test-rbac/default-protected').expect(401);

    // 6b. Register & verify a Doctor -> doctor starts as PENDING (never auto-verified!)
    const docEmail = makeEmail('doctor.rbac');
    const docPass = 'DoctorPass#2026';

    const docReg = await request(httpServer)
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', ip)
      .send({
        email: docEmail,
        password: docPass,
        confirmPassword: docPass,
        fullName: 'Dr. Synthetic Pending',
        role: 'doctor',
        specialty: 'Dermatology',
        acceptTerms: true,
      })
      .expect(201);

    expect(
      (docReg.body as { user: { doctorVerificationStatus?: string } }).user
        .doctorVerificationStatus,
    ).toBe('pending');

    const docOtp = await readLatestOtpFromMailpit(docEmail);
    await request(httpServer)
      .post('/api/v1/auth/verify-email')
      .set('X-Forwarded-For', ip)
      .send({ email: docEmail, code: docOtp })
      .expect(200);

    const docLogin = await request(httpServer)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', ip)
      .send({ email: docEmail, password: docPass })
      .expect(200);

    const docToken = (docLogin.body as { accessToken: string }).accessToken;
    const docRefresh = (docLogin.body as { refreshToken: string }).refreshToken;
    const docId = (docLogin.body as { user: { id: string } }).user.id;

    // Doctor accesses general authenticated route -> 200
    await request(httpServer)
      .get('/api/v1/test-rbac/default-protected')
      .set('Authorization', `Bearer ${docToken}`)
      .expect(200);

    // Doctor accessing Admin-only route -> 403 Forbidden
    await request(httpServer)
      .get('/api/v1/test-rbac/admin-only')
      .set('Authorization', `Bearer ${docToken}`)
      .expect(403);

    // Unverified (pending) Doctor attempting verified-doctor route -> 403 Forbidden!
    await request(httpServer)
      .get('/api/v1/test-rbac/verified-doctor-only')
      .set('Authorization', `Bearer ${docToken}`)
      .expect(403);

    // Promote doctor to verified in DB -> now verified-doctor route succeeds (200)
    await prisma.doctorProfile.update({
      where: { userId: docId },
      data: {
        verificationStatus: DoctorVerificationStatus.verified,
        verifiedAt: new Date(),
      },
    });

    await request(httpServer)
      .get('/api/v1/test-rbac/verified-doctor-only')
      .set('Authorization', `Bearer ${docToken}`)
      .expect(200);

    // Suspend doctor account -> immediately blocked from protected routes (403), refresh (403), and login (403)!
    await prisma.user.update({
      where: { id: docId },
      data: { status: UserStatus.suspended },
    });

    await request(httpServer)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${docToken}`)
      .expect(403);

    await request(httpServer)
      .post('/api/v1/auth/refresh')
      .set('X-Forwarded-For', ip)
      .send({ refreshToken: docRefresh })
      .expect(403);

    await request(httpServer)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', ip)
      .send({ email: docEmail, password: docPass })
      .expect(403);
  });

  it('7. validates Google and Apple OAuth login, account linking rules, unverified email blocking, and role-escalation rejection', async () => {
    const ip = '10.10.6.1';

    // 7a. OAuth admin role escalation rejected by DTO validation -> 400
    await request(httpServer)
      .post('/api/v1/auth/oauth/google')
      .set('X-Forwarded-For', ip)
      .send({ idToken: 'mock-google-token', role: 'admin' })
      .expect(400);

    // 7b. Reject unverified provider email -> 403
    const unverifiedOAuthEmail = makeEmail('oauth.unverified');
    mockGoogleVerify.mockResolvedValueOnce({
      provider: OAuthProvider.google,
      subject: `google-sub-${randomUUID()}`,
      email: unverifiedOAuthEmail,
      emailVerified: false,
      fullName: 'Unverified Google Email',
    });

    await request(httpServer)
      .post('/api/v1/auth/oauth/google')
      .set('X-Forwarded-For', ip)
      .send({ idToken: 'mock-unverified-token', role: 'patient' })
      .expect(403);

    // 7c. Brand-new Apple OAuth doctor registration -> creates pending doctor (never verified!)
    const appleDocEmail = makeEmail('apple.doc');
    const appleSub = `apple-sub-${randomUUID()}`;
    mockAppleVerify.mockResolvedValue({
      provider: OAuthProvider.apple,
      subject: appleSub,
      email: appleDocEmail,
      emailVerified: true,
      fullName: 'Dr. Apple Synthetic',
    });

    // Missing role on brand-new OAuth account -> 400
    await request(httpServer)
      .post('/api/v1/auth/oauth/apple')
      .set('X-Forwarded-For', ip)
      .send({ idToken: 'mock-apple-token', nonce: 'nonce-123' })
      .expect(400);

    const appleRegRes = await request(httpServer)
      .post('/api/v1/auth/oauth/apple')
      .set('X-Forwarded-For', ip)
      .send({
        idToken: 'mock-apple-token',
        role: 'doctor',
        nonce: 'nonce-123',
      })
      .expect(200);

    expect(appleRegRes.body).toMatchObject({
      tokenType: 'Bearer',
      user: {
        email: appleDocEmail,
        role: 'doctor',
        emailVerified: true,
        doctorVerificationStatus: 'pending',
      },
    });

    // Repeat login with same Apple sub succeeds without needing role again
    await request(httpServer)
      .post('/api/v1/auth/oauth/apple')
      .set('X-Forwarded-For', ip)
      .send({ idToken: 'mock-apple-token' })
      .expect(200);

    // 7d. Block auto-linking OAuth onto an UNVERIFIED local email account -> 409 Conflict
    const unverifiedLocalEmail = makeEmail('local.unverified');
    await request(httpServer)
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', ip)
      .send({
        email: unverifiedLocalEmail,
        password: 'LocalPass#2026',
        confirmPassword: 'LocalPass#2026',
        fullName: 'Unverified Local Victim',
        role: 'patient',
        acceptTerms: true,
      })
      .expect(201);

    mockGoogleVerify.mockResolvedValueOnce({
      provider: OAuthProvider.google,
      subject: `google-hijack-${randomUUID()}`,
      email: unverifiedLocalEmail,
      emailVerified: true,
    });

    await request(httpServer)
      .post('/api/v1/auth/oauth/google')
      .set('X-Forwarded-For', ip)
      .send({ idToken: 'mock-google-link-attempt' })
      .expect(409);

    // Verify local email first -> now verified-to-verified Google linking succeeds (200),
    // while mismatched role ('doctor' on existing 'patient') is rejected with 409!
    const localOtp = await readLatestOtpFromMailpit(unverifiedLocalEmail);
    await request(httpServer)
      .post('/api/v1/auth/verify-email')
      .set('X-Forwarded-For', ip)
      .send({ email: unverifiedLocalEmail, code: localOtp })
      .expect(200);

    const validGoogleSub = `google-legit-${randomUUID()}`;
    mockGoogleVerify.mockResolvedValue({
      provider: OAuthProvider.google,
      subject: validGoogleSub,
      email: unverifiedLocalEmail,
      emailVerified: true,
    });

    await request(httpServer)
      .post('/api/v1/auth/oauth/google')
      .set('X-Forwarded-For', ip)
      .send({ idToken: 'mock-google-wrong-role', role: 'doctor' })
      .expect(409);

    await request(httpServer)
      .post('/api/v1/auth/oauth/google')
      .set('X-Forwarded-For', ip)
      .send({ idToken: 'mock-google-valid-link' })
      .expect(200);

    // 7e. Invalid OAuth token rejected by verifier -> 401
    mockGoogleVerify.mockRejectedValueOnce(
      new UnauthorizedException('Invalid OAuth identity token signature'),
    );
    await request(httpServer)
      .post('/api/v1/auth/oauth/google')
      .set('X-Forwarded-For', ip)
      .send({ idToken: 'forged-token' })
      .expect(401);
  });
});
