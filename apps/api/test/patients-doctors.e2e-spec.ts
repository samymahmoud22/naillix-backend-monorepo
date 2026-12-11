import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  ConsultationStatus,
  ConsultationType,
  DoctorVerificationStatus,
  Gender,
  PlanBillingInterval,
  Prisma,
  PrismaClient,
  SubscriptionStatus,
  UserRole,
  UserStatus,
} from '@prisma/client';
import sharp from 'sharp';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { RedisService } from '../src/common/redis/redis.service';
import { StorageService } from '../src/common/storage/storage.service';
import {
  APPLE_OAUTH_VERIFIER,
  GOOGLE_OAUTH_VERIFIER,
  IOAuthProviderVerifier,
} from '../src/modules/auth/providers/oauth-verifier.interface';

interface MailpitSearchResponse {
  messages?: Array<{ ID: string }>;
}

interface MailpitMessageDetail {
  Text?: string;
}

describe('Phase 05 — Patients, Doctors & Private Storage (e2e)', () => {
  let app: INestApplication;
  let httpServer: Server;
  let prisma: PrismaService;
  let redis: RedisService;
  let storageService: StorageService;
  let devDbPrisma: PrismaClient | null = null;
  let devDbUserCountBefore = 0;

  const trackedEmails: string[] = [];
  const createdPlanIds: string[] = [];
  const uploadedObjectKeys: string[] = [];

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

  const readLatestOtpFromMailpit = async (recipientEmail: string): Promise<string> => {
    let latestMsg: { ID: string } | undefined;
    for (let attempt = 0; attempt < 25; attempt += 1) {
      const searchRes = await fetch(
        `http://localhost:8025/api/v1/search?query=${encodeURIComponent(`to:${recipientEmail}`)}`,
      );
      if (searchRes.ok) {
        const searchBody = (await searchRes.json()) as MailpitSearchResponse;
        latestMsg = searchBody.messages?.[0];
        if (latestMsg) break;
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }

    if (!latestMsg) {
      throw new Error(`No Mailpit email found for ${recipientEmail}`);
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
    fullName: string,
    password = 'Phase05Pass#2026',
  ): Promise<{
    id: string;
    email: string;
    accessToken: string;
  }> => {
    const email = makeEmail(`p5.${role}`);
    await request(httpServer)
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', ip)
      .send({
        email,
        password,
        confirmPassword: password,
        fullName,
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
      user: { id: string };
    };

    return {
      id: body.user.id,
      email,
      accessToken: body.accessToken,
    };
  };

  const createSyntheticJpegWithExif = async (): Promise<Buffer> => {
    return sharp({
      create: { width: 48, height: 48, channels: 3, background: { r: 22, g: 145, b: 170 } },
    })
      .withMetadata({
        exif: {
          IFD0: {
            Make: 'SyntheticPhone',
            Model: 'GPSCamera-Cairo',
            Artist: 'SensitivePII',
          },
        },
      })
      .jpeg({ quality: 90 })
      .toBuffer();
  };

  const createSyntheticWebp = async (): Promise<Buffer> => {
    return sharp({
      create: { width: 32, height: 32, channels: 3, background: { r: 100, g: 50, b: 200 } },
    })
      .webp()
      .toBuffer();
  };

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.ARGON2_MEMORY_COST_KIB = '16384';
    process.env.ARGON2_TIME_COST = '2';

    if (!process.env.JWT_ACCESS_SECRET || process.env.JWT_ACCESS_SECRET.length < 32) {
      process.env.JWT_ACCESS_SECRET = `synthetic_p5_access_secret_${randomUUID()}`;
    }
    if (!process.env.JWT_REFRESH_SECRET || process.env.JWT_REFRESH_SECRET.length < 32) {
      process.env.JWT_REFRESH_SECRET = `synthetic_p5_refresh_secret_${randomUUID()}`;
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

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();

    httpServer = app.getHttpServer() as Server;
    prisma = moduleFixture.get<PrismaService>(PrismaService);
    redis = moduleFixture.get<RedisService>(RedisService);
    await redis.clearTestRateLimitKeys();
    storageService = moduleFixture.get<StorageService>(StorageService);
  });

  afterAll(async () => {
    try {
      for (const key of uploadedObjectKeys) {
        await storageService.deleteObject(key).catch(() => undefined);
      }

      if (trackedEmails.length > 0) {
        const users = await prisma.user.findMany({
          where: { email: { in: trackedEmails } },
          select: { id: true },
        });
        const userIds = users.map((u) => u.id);
        if (userIds.length > 0) {
          await prisma.consultationRating.deleteMany({
            where: {
              OR: [{ doctorId: { in: userIds } }, { patientId: { in: userIds } }],
            },
          });
          await prisma.consultation.deleteMany({
            where: {
              OR: [{ doctorId: { in: userIds } }, { patientId: { in: userIds } }],
            },
          });
          await prisma.doctorAvailability.deleteMany({
            where: { doctorId: { in: userIds } },
          });
          await prisma.doctorProfile.deleteMany({
            where: { userId: { in: userIds } },
          });
          await prisma.patientProfile.deleteMany({
            where: { userId: { in: userIds } },
          });
          await prisma.subscription.deleteMany({
            where: { userId: { in: userIds } },
          });
          await prisma.auditLog.deleteMany({
            where: { actorId: { in: userIds } },
          });
          await prisma.refreshToken.deleteMany({
            where: { userId: { in: userIds } },
          });
          await prisma.user.deleteMany({
            where: { id: { in: userIds } },
          });
        }
      }

      if (createdPlanIds.length > 0) {
        await prisma.plan.deleteMany({
          where: { id: { in: createdPlanIds } },
        });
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

  // ==========================================================================
  // 1. Patients Module E2E
  // ==========================================================================

  describe('PatientsModule (/api/v1/patients)', () => {
    it('blocks unauthenticated access and blocks doctors from patient routes', async () => {
      await request(httpServer).get('/api/v1/patients/me').expect(401);

      const doctor = await registerVerifyAndLogin('doctor', '10.50.1.1', 'Dr. Role Guard');
      await request(httpServer)
        .get('/api/v1/patients/me')
        .set('Authorization', `Bearer ${doctor.accessToken}`)
        .expect(403);

      await request(httpServer)
        .put('/api/v1/patients/me')
        .set('Authorization', `Bearer ${doctor.accessToken}`)
        .send({ allergies: ['Penicillin'] })
        .expect(403);
    });

    it('creates & updates patient profile, strips EXIF from MinIO avatar, replaces old avatar object, and prevents mass assignment / sensitive audit logging', async () => {
      const patient = await registerVerifyAndLogin('patient', '10.50.1.2', 'Nourhan Synthetic');

      // Initial profile auto-provisioned cleanly
      const initialRes = await request(httpServer)
        .get('/api/v1/patients/me')
        .set('Authorization', `Bearer ${patient.accessToken}`)
        .expect(200);

      expect(initialRes.body).toMatchObject({
        userId: patient.id,
        email: patient.email,
        fullName: 'Nourhan Synthetic',
        isProfileComplete: false,
        stats: {
          scansCount: 0,
          doctorsCount: 0,
          consultationsCount: 0,
        },
      });

      // Mass assignment attempt must fail 400
      await request(httpServer)
        .put('/api/v1/patients/me')
        .set('Authorization', `Bearer ${patient.accessToken}`)
        .send({
          gender: Gender.female,
          role: 'admin',
        })
        .expect(400);

      // Future DOB must fail 400
      await request(httpServer)
        .put('/api/v1/patients/me')
        .set('Authorization', `Bearer ${patient.accessToken}`)
        .send({ dateOfBirth: '2040-01-01' })
        .expect(400);

      // Valid medical profile update
      const updatedRes = await request(httpServer)
        .put('/api/v1/patients/me')
        .set('Authorization', `Bearer ${patient.accessToken}`)
        .send({
          dateOfBirth: '1997-04-20',
          gender: Gender.female,
          allergies: ['Penicillin', '  Latex ', 'Penicillin'],
          medicalConditions: ['Psoriasis'],
          inheritedConditions: ['Hypertrophic Cardiomyopathy'],
          currentMedications: 'Vitamin D 1000IU',
          notesForDoctor: 'Synthetic discoloration test note',
        })
        .expect(200);

      expect(updatedRes.body).toMatchObject({
        dateOfBirth: '1997-04-20',
        gender: Gender.female,
        allergies: ['Penicillin', 'Latex'],
        medicalConditions: ['Psoriasis'],
        inheritedConditions: ['Hypertrophic Cardiomyopathy'],
        currentMedications: 'Vitamin D 1000IU',
        notesForDoctor: 'Synthetic discoloration test note',
        isProfileComplete: true,
      });

      // Verify AuditLog only records field names, never medical values
      const auditEntry = await prisma.auditLog.findFirst({
        where: { actorId: patient.id, action: 'patients.profile_updated' },
        orderBy: { createdAt: 'desc' },
      });
      expect(auditEntry).not.toBeNull();
      const serializedMetadata = JSON.stringify(auditEntry?.metadata ?? {});
      expect(serializedMetadata).toContain('allergies');
      expect(serializedMetadata).not.toContain('Penicillin');
      expect(serializedMetadata).not.toContain('Hypertrophic Cardiomyopathy');

      // Disguised executable posing as image must be rejected (400)
      await request(httpServer)
        .post('/api/v1/patients/me/avatar')
        .set('Authorization', `Bearer ${patient.accessToken}`)
        .attach('file', Buffer.from('MZ\x90\x00not-an-image'), {
          filename: 'malware.jpg',
          contentType: 'image/jpeg',
        })
        .expect(400);

      // Upload valid EXIF-tagged JPEG avatar
      const exifJpeg = await createSyntheticJpegWithExif();
      const firstUpload = await request(httpServer)
        .post('/api/v1/patients/me/avatar')
        .set('Authorization', `Bearer ${patient.accessToken}`)
        .attach('file', exifJpeg, {
          filename: 'avatar.jpg',
          contentType: 'image/jpeg',
        })
        .expect(200);

      const firstBody = firstUpload.body as {
        storageKey: string;
        mimeType: string;
        presignedUrl: string;
        expiresInSec: number;
      };
      uploadedObjectKeys.push(firstBody.storageKey);

      expect(firstBody.storageKey).toMatch(new RegExp(`^avatars/${patient.id}/`));
      expect(firstBody.mimeType).toBe('image/jpeg');
      expect(firstBody.expiresInSec).toBeGreaterThan(0);
      expect(await storageService.objectExists(firstBody.storageKey)).toBe(true);

      // Download via presigned URL and confirm EXIF was stripped
      const signedGet = await fetch(firstBody.presignedUrl);
      expect(signedGet.status).toBe(200);
      const downloadedMeta = await sharp(Buffer.from(await signedGet.arrayBuffer())).metadata();
      expect(downloadedMeta.exif).toBeUndefined();

      // Upload replacement WebP avatar and confirm previous MinIO object is deleted
      const webpBuf = await createSyntheticWebp();
      const secondUpload = await request(httpServer)
        .post('/api/v1/patients/me/avatar')
        .set('Authorization', `Bearer ${patient.accessToken}`)
        .attach('file', webpBuf, {
          filename: 'avatar2.webp',
          contentType: 'image/webp',
        })
        .expect(200);

      const secondBody = secondUpload.body as { storageKey: string; mimeType: string };
      uploadedObjectKeys.push(secondBody.storageKey);

      expect(secondBody.storageKey).not.toBe(firstBody.storageKey);
      expect(secondBody.mimeType).toBe('image/webp');
      expect(await storageService.objectExists(secondBody.storageKey)).toBe(true);
      expect(await storageService.objectExists(firstBody.storageKey)).toBe(false);
    });
  });

  // ==========================================================================
  // 2. Doctors Self-Service, Availability & Public Directory E2E
  // ==========================================================================

  describe('DoctorsModule (/api/v1/doctors)', () => {
    it('enforces doctor role, rejects privilege escalation / overlapping slots, and saves availability + avatar', async () => {
      const patient = await registerVerifyAndLogin('patient', '10.50.2.1', 'Patient Blocked');
      const doctor = await registerVerifyAndLogin('doctor', '10.50.2.2', 'Dr. Khaled Synthetic');

      // Patient cannot access /doctors/me routes
      await request(httpServer)
        .get('/api/v1/doctors/me')
        .set('Authorization', `Bearer ${patient.accessToken}`)
        .expect(403);

      await request(httpServer)
        .put('/api/v1/doctors/me/availability')
        .set('Authorization', `Bearer ${patient.accessToken}`)
        .send({ slots: [] })
        .expect(403);

      // Doctor cannot escalate verificationStatus, ratingAvg, or role via PUT /doctors/me
      await request(httpServer)
        .put('/api/v1/doctors/me')
        .set('Authorization', `Bearer ${doctor.accessToken}`)
        .send({
          specialty: 'Dermatology',
          verificationStatus: DoctorVerificationStatus.verified,
        })
        .expect(400);

      await request(httpServer)
        .put('/api/v1/doctors/me')
        .set('Authorization', `Bearer ${doctor.accessToken}`)
        .send({
          ratingAvg: 5,
        })
        .expect(400);

      // Valid doctor profile update
      const profileUpdateRes = await request(httpServer)
        .put('/api/v1/doctors/me')
        .set('Authorization', `Bearer ${doctor.accessToken}`)
        .send({
          dateOfBirth: '1985-08-15',
          gender: Gender.male,
          specialty: 'Dermatology',
          bio: 'Synthetic dermatologist bio for testing.',
          yearsExperience: 12,
          medicalDegree: 'MD Dermatology',
          university: 'Cairo University',
          licenseNumber: 'SYNTH-EG-1234',
          licenseExpiresAt: '2029-12-31',
          clinicName: 'Maadi Skin Clinic',
          clinicCity: 'Cairo',
          clinicAddress: '10 Road 9, Maadi, Cairo',
          videoFeeEgp: 350,
          chatFeeEgp: 220,
          clinicFeeEgp: 550,
          sessionDurationMin: 30,
        })
        .expect(200);

      expect(profileUpdateRes.body).toMatchObject({
        userId: doctor.id,
        specialty: 'Dermatology',
        verificationStatus: DoctorVerificationStatus.pending,
        hasActiveProSubscription: false,
        isProfileComplete: true,
        fees: {
          videoFeeEgp: 350,
          chatFeeEgp: 220,
          clinicFeeEgp: 550,
          sessionDurationMin: 30,
        },
      });
      // Private encrypted IBAN is never exposed
      expect((profileUpdateRes.body as Record<string, unknown>).payoutBankIbanEnc).toBeUndefined();

      // Upload doctor avatar to MinIO
      const doctorAvatar = await createSyntheticJpegWithExif();
      const avatarRes = await request(httpServer)
        .post('/api/v1/doctors/me/avatar')
        .set('Authorization', `Bearer ${doctor.accessToken}`)
        .attach('file', doctorAvatar, {
          filename: 'doc.jpg',
          contentType: 'image/jpeg',
        })
        .expect(200);

      const avatarBody = avatarRes.body as { storageKey: string; presignedUrl: string };
      uploadedObjectKeys.push(avatarBody.storageKey);
      expect(avatarBody.storageKey).toMatch(new RegExp(`^avatars/${doctor.id}/`));
      expect(await storageService.objectExists(avatarBody.storageKey)).toBe(true);

      // Overlapping availability slots rejected with 400
      const overlapRes = await request(httpServer)
        .put('/api/v1/doctors/me/availability')
        .set('Authorization', `Bearer ${doctor.accessToken}`)
        .send({
          timezone: 'Africa/Cairo',
          slots: [
            { dayOfWeek: 0, startTime: '09:00', endTime: '13:00', isAvailable: true },
            { dayOfWeek: 0, startTime: '12:00', endTime: '15:00', isAvailable: true },
          ],
        })
        .expect(400);
      expect(JSON.stringify(overlapRes.body)).toContain('Overlapping');

      // Invalid endTime <= startTime rejected
      await request(httpServer)
        .put('/api/v1/doctors/me/availability')
        .set('Authorization', `Bearer ${doctor.accessToken}`)
        .send({
          slots: [{ dayOfWeek: 1, startTime: '18:00', endTime: '17:00', isAvailable: true }],
        })
        .expect(400);

      // Invalid IANA timezone rejected
      await request(httpServer)
        .put('/api/v1/doctors/me/availability')
        .set('Authorization', `Bearer ${doctor.accessToken}`)
        .send({
          timezone: 'Invalid/Zone_XYZ',
          slots: [],
        })
        .expect(400);

      // Valid weekly schedule saved & retrieved
      const savedAvail = await request(httpServer)
        .put('/api/v1/doctors/me/availability')
        .set('Authorization', `Bearer ${doctor.accessToken}`)
        .send({
          timezone: 'Africa/Cairo',
          slots: [
            { dayOfWeek: 0, startTime: '09:00', endTime: '12:00', isAvailable: true },
            { dayOfWeek: 0, startTime: '12:00', endTime: '16:00', isAvailable: true },
            { dayOfWeek: 3, startTime: '18:00', endTime: '21:00', isAvailable: true },
          ],
        })
        .expect(200);

      expect(savedAvail.body).toMatchObject({
        timezone: 'Africa/Cairo',
      });
      expect((savedAvail.body as { slots: unknown[] }).slots).toHaveLength(3);

      const fetchedAvail = await request(httpServer)
        .get('/api/v1/doctors/me/availability')
        .set('Authorization', `Bearer ${doctor.accessToken}`)
        .expect(200);
      expect((fetchedAvail.body as { slots: unknown[] }).slots).toHaveLength(3);
    });

    type DirectoryDoctor = Awaited<ReturnType<typeof registerVerifyAndLogin>>;
    let eligibleDoc1: DirectoryDoctor, eligibleDoc2: DirectoryDoctor;
    let pendingDoc: DirectoryDoctor,
      unsubscribedDoc: DirectoryDoctor,
      suspendedDoc: DirectoryDoctor;

    beforeAll(async () => {
      [eligibleDoc1, eligibleDoc2] = await Promise.all([
        registerVerifyAndLogin('doctor', '10.50.3.2', 'Dr. Hana TopRated'),
        registerVerifyAndLogin('doctor', '10.50.3.3', 'Dr. Tarek BestPrice'),
      ]);
    });
    beforeAll(async () => {
      [pendingDoc, unsubscribedDoc, suspendedDoc] = await Promise.all([
        registerVerifyAndLogin('doctor', '10.50.3.4', 'Dr. Pending Hidden'),
        registerVerifyAndLogin('doctor', '10.50.3.5', 'Dr. NoSub Hidden'),
        registerVerifyAndLogin('doctor', '10.50.3.6', 'Dr. Suspended Hidden'),
      ]);
    });

    it('lists ONLY verified, active, Naillix Pro-subscribed doctors, supports filters/sorting, and strips sensitive PII/licenses/IBAN', async () => {
      const patient = await registerVerifyAndLogin('patient', '10.50.3.1', 'Omar Kareem');

      // Unauthenticated request to directory must return 401
      await request(httpServer).get('/api/v1/doctors').expect(401);

      // Create synthetic Pro subscription plan
      const proPlanCode = `naillix_pro_test_${randomUUID().slice(0, 8)}`;
      const plan = await prisma.plan.create({
        data: {
          code: proPlanCode,
          nameEn: 'Naillix Pro Test',
          nameAr: 'نيليكس برو تجريبي',
          targetRole: UserRole.doctor,
          billingInterval: PlanBillingInterval.monthly,
          priceEgp: new Prisma.Decimal('499.00'),
          isActive: true,
        },
      });
      createdPlanIds.push(plan.id);

      const futureEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
      const now = new Date();

      // Eligible Doctor 1: Cairo Dermatology, rating 4.9, video 400 EGP, verified + Pro
      await prisma.doctorProfile.upsert({
        where: { userId: eligibleDoc1.id },
        update: {
          specialty: 'Dermatology',
          yearsExperience: 14,
          clinicName: 'Zamalek Nail Center',
          clinicCity: 'Cairo',
          clinicAddress: '15 Hassan Sabry, Zamalek, Cairo',
          licenseNumber: 'SECRET-LIC-991',
          verificationNotes: 'INTERNAL-REVIEW-NOTE-001',
          payoutBankIbanEnc: 'ENCRYPTED-IBAN-SECRET-001',
          videoFeeEgp: new Prisma.Decimal('400.00'),
          chatFeeEgp: new Prisma.Decimal('250.00'),
          clinicFeeEgp: new Prisma.Decimal('600.00'),
          ratingAvg: new Prisma.Decimal('4.90'),
          ratingCount: 120,
          verificationStatus: DoctorVerificationStatus.verified,
          verifiedAt: now,
        },
        create: {
          userId: eligibleDoc1.id,
          specialty: 'Dermatology',
          yearsExperience: 14,
          clinicName: 'Zamalek Nail Center',
          clinicCity: 'Cairo',
          clinicAddress: '15 Hassan Sabry, Zamalek, Cairo',
          licenseNumber: 'SECRET-LIC-991',
          verificationNotes: 'INTERNAL-REVIEW-NOTE-001',
          payoutBankIbanEnc: 'ENCRYPTED-IBAN-SECRET-001',
          videoFeeEgp: new Prisma.Decimal('400.00'),
          chatFeeEgp: new Prisma.Decimal('250.00'),
          clinicFeeEgp: new Prisma.Decimal('600.00'),
          ratingAvg: new Prisma.Decimal('4.90'),
          ratingCount: 120,
          verificationStatus: DoctorVerificationStatus.verified,
          verifiedAt: now,
        },
      });
      await prisma.subscription.create({
        data: {
          userId: eligibleDoc1.id,
          planId: plan.id,
          planCode: proPlanCode,
          status: SubscriptionStatus.active,
          currentPeriodStart: now,
          currentPeriodEnd: futureEnd,
        },
      });
      const completedConsult = await prisma.consultation.create({
        data: {
          patientId: patient.id,
          doctorId: eligibleDoc1.id,
          type: ConsultationType.video,
          status: ConsultationStatus.completed,
          scheduledAt: new Date(now.getTime() - 24 * 60 * 60 * 1000),
          durationMin: 30,
          feeEgp: new Prisma.Decimal('400.00'),
        },
      });
      await prisma.consultationRating.create({
        data: {
          consultationId: completedConsult.id,
          doctorId: eligibleDoc1.id,
          patientId: patient.id,
          rating: 5,
          comment: 'Very clear explanation!',
        },
      });

      // Eligible Doctor 2: Alexandria Podiatry, rating 4.3, video 200 EGP, verified + Pro
      await prisma.doctorProfile.upsert({
        where: { userId: eligibleDoc2.id },
        update: {
          specialty: 'Podiatry',
          yearsExperience: 6,
          clinicCity: 'Alexandria',
          clinicAddress: null,
          videoFeeEgp: new Prisma.Decimal('200.00'),
          chatFeeEgp: new Prisma.Decimal('150.00'),
          clinicFeeEgp: new Prisma.Decimal('0.00'),
          ratingAvg: new Prisma.Decimal('4.30'),
          ratingCount: 25,
          verificationStatus: DoctorVerificationStatus.verified,
          verifiedAt: now,
        },
        create: {
          userId: eligibleDoc2.id,
          specialty: 'Podiatry',
          yearsExperience: 6,
          clinicCity: 'Alexandria',
          clinicAddress: null,
          videoFeeEgp: new Prisma.Decimal('200.00'),
          chatFeeEgp: new Prisma.Decimal('150.00'),
          clinicFeeEgp: new Prisma.Decimal('0.00'),
          ratingAvg: new Prisma.Decimal('4.30'),
          ratingCount: 25,
          verificationStatus: DoctorVerificationStatus.verified,
          verifiedAt: now,
        },
      });
      await prisma.subscription.create({
        data: {
          userId: eligibleDoc2.id,
          planId: plan.id,
          planCode: proPlanCode,
          status: SubscriptionStatus.active,
          currentPeriodStart: now,
          currentPeriodEnd: futureEnd,
        },
      });

      // Pending Doctor (has Pro, NOT verified -> MUST BE EXCLUDED)
      await prisma.doctorProfile.upsert({
        where: { userId: pendingDoc.id },
        update: {
          specialty: 'Dermatology',
          verificationStatus: DoctorVerificationStatus.pending,
        },
        create: {
          userId: pendingDoc.id,
          specialty: 'Dermatology',
          verificationStatus: DoctorVerificationStatus.pending,
        },
      });
      await prisma.subscription.create({
        data: {
          userId: pendingDoc.id,
          planId: plan.id,
          planCode: proPlanCode,
          status: SubscriptionStatus.active,
          currentPeriodStart: now,
          currentPeriodEnd: futureEnd,
        },
      });

      // Verified Doctor WITHOUT Pro subscription (MUST BE EXCLUDED)
      await prisma.doctorProfile.upsert({
        where: { userId: unsubscribedDoc.id },
        update: {
          specialty: 'Dermatology',
          verificationStatus: DoctorVerificationStatus.verified,
          verifiedAt: now,
        },
        create: {
          userId: unsubscribedDoc.id,
          specialty: 'Dermatology',
          verificationStatus: DoctorVerificationStatus.verified,
          verifiedAt: now,
        },
      });

      // Suspended Verified + Pro Doctor (MUST BE EXCLUDED)
      await prisma.doctorProfile.upsert({
        where: { userId: suspendedDoc.id },
        update: {
          specialty: 'Dermatology',
          verificationStatus: DoctorVerificationStatus.verified,
          verifiedAt: now,
        },
        create: {
          userId: suspendedDoc.id,
          specialty: 'Dermatology',
          verificationStatus: DoctorVerificationStatus.verified,
          verifiedAt: now,
        },
      });
      await prisma.subscription.create({
        data: {
          userId: suspendedDoc.id,
          planId: plan.id,
          planCode: proPlanCode,
          status: SubscriptionStatus.active,
          currentPeriodStart: now,
          currentPeriodEnd: futureEnd,
        },
      });
      await prisma.user.update({
        where: { id: suspendedDoc.id },
        data: { status: UserStatus.suspended },
      });

      // Directory list: includes eligibleDoc1 & eligibleDoc2, excludes pending, unsubscribed, suspended
      const listRes = await request(httpServer)
        .get('/api/v1/doctors?limit=50')
        .set('Authorization', `Bearer ${patient.accessToken}`)
        .expect(200);

      const items = (listRes.body as { items: Array<Record<string, unknown>> }).items;
      const returnedIds = items.map((d) => d.id);
      expect(returnedIds).toContain(eligibleDoc1.id);
      expect(returnedIds).toContain(eligibleDoc2.id);
      expect(returnedIds).not.toContain(pendingDoc.id);
      expect(returnedIds).not.toContain(unsubscribedDoc.id);
      expect(returnedIds).not.toContain(suspendedDoc.id);

      // Ensure zero private/sensitive data leaks in directory JSON
      const serializedList = JSON.stringify(listRes.body);
      expect(serializedList).not.toContain(eligibleDoc1.email);
      expect(serializedList).not.toContain('SECRET-LIC-991');
      expect(serializedList).not.toContain('INTERNAL-REVIEW-NOTE-001');
      expect(serializedList).not.toContain('ENCRYPTED-IBAN-SECRET-001');

      // Filter by location=Alexandria & sort=best_price
      const filteredRes = await request(httpServer)
        .get('/api/v1/doctors?location=Alexandria&sort=best_price')
        .set('Authorization', `Bearer ${patient.accessToken}`)
        .expect(200);
      const filteredIds = (filteredRes.body as { items: Array<{ id: string }> }).items.map(
        (d) => d.id,
      );
      expect(filteredIds).toContain(eligibleDoc2.id);
      expect(filteredIds).not.toContain(eligibleDoc1.id);

      // Filter by specialty=Dermatology & minFee=300
      const specRes = await request(httpServer)
        .get('/api/v1/doctors?specialty=Dermatology&minFee=300&consultationType=clinic')
        .set('Authorization', `Bearer ${patient.accessToken}`)
        .expect(200);
      const specIds = (specRes.body as { items: Array<{ id: string }> }).items.map((d) => d.id);
      expect(specIds).toContain(eligibleDoc1.id);
      expect(specIds).not.toContain(eligibleDoc2.id);

      // Single doctor detail returns anonymized reviewer name ('Omar K.') and excludes private fields
      const detailRes = await request(httpServer)
        .get(`/api/v1/doctors/${eligibleDoc1.id}`)
        .set('Authorization', `Bearer ${patient.accessToken}`)
        .expect(200);
      expect(detailRes.body).toMatchObject({
        id: eligibleDoc1.id,
        fullName: 'Dr. Hana TopRated',
        verified: true,
        supportedConsultationTypes: ['video', 'chat', 'clinic'],
      });
      const detailReviews = (
        detailRes.body as { recentReviews: Array<{ authorDisplay: string; rating: number }> }
      ).recentReviews;
      expect(detailReviews[0]).toMatchObject({
        authorDisplay: 'Omar K.',
        rating: 5,
      });
      const serializedDetail = JSON.stringify(detailRes.body);
      expect(serializedDetail).not.toContain('SECRET-LIC-991');
      expect(serializedDetail).not.toContain('ENCRYPTED-IBAN-SECRET-001');

      // Non-eligible doctors return 404 by ID
      await request(httpServer)
        .get(`/api/v1/doctors/${pendingDoc.id}`)
        .set('Authorization', `Bearer ${patient.accessToken}`)
        .expect(404);
      await request(httpServer)
        .get(`/api/v1/doctors/${unsubscribedDoc.id}`)
        .set('Authorization', `Bearer ${patient.accessToken}`)
        .expect(404);
      await request(httpServer)
        .get(`/api/v1/doctors/${suspendedDoc.id}`)
        .set('Authorization', `Bearer ${patient.accessToken}`)
        .expect(404);
    });
  });
});
