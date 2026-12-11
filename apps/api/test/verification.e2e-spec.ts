import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { Controller, Get, INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  DoctorDocumentType,
  DoctorVerificationStatus,
  DocumentVerificationStatus,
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
import { CurrentUser } from '../src/common/decorators/current-user.decorator';
import { Roles } from '../src/common/decorators/roles.decorator';
import { RequireVerifiedDoctor } from '../src/common/decorators/verified-doctor.decorator';
import type { AuthenticatedUser } from '../src/common/interfaces/authenticated-user.interface';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { RedisService } from '../src/common/redis/redis.service';
import { StorageService } from '../src/common/storage/storage.service';
import {
  APPLE_OAUTH_VERIFIER,
  GOOGLE_OAUTH_VERIFIER,
  IOAuthProviderVerifier,
} from '../src/modules/auth/providers/oauth-verifier.interface';
import { PasswordService } from '../src/modules/auth/password.service';

@Controller('test-verification-probe')
class TestVerificationGuardProbeController {
  @Roles(UserRole.doctor)
  @RequireVerifiedDoctor()
  @Get('practice')
  checkPractice(@CurrentUser() user: AuthenticatedUser): { doctorId: string } {
    return { doctorId: user.id };
  }
}

interface MailpitSearchResponse {
  messages?: Array<{ ID: string; Subject?: string }>;
}

interface MailpitMessageDetail {
  Subject?: string;
  Text?: string;
}

describe('Phase 06 — Doctor Verification, Documents, Admin Review & Concurrency (e2e)', () => {
  let app: INestApplication;
  let httpServer: Server;
  let prisma: PrismaService;
  let redis: RedisService;
  let storageService: StorageService;
  let passwordService: PasswordService;
  let devDbPrisma: PrismaClient | null = null;
  let devDbUserCountBefore = 0;

  const trackedEmails: string[] = [];
  const createdPlanIds: string[] = [];
  const uploadedStorageKeys: string[] = [];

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

  const readLatestMessageFromMailpit = async (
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
    throw new Error(
      `No matching Mailpit email found for ${recipientEmail} (subject filter=${subjectSubstring ?? 'any'})`,
    );
  };

  const registerVerifyAndLogin = async (
    role: 'patient' | 'doctor',
    ip: string,
    fullName: string,
    password = 'Phase06Pass#2026',
  ): Promise<{ id: string; email: string; accessToken: string }> => {
    const email = makeEmail(`p6.${role}`);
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

    const msg = await readLatestMessageFromMailpit(email, 'Verify your email');
    const otp = msg.Text?.match(/Verification code:\s*(\d{6})/)?.[1];
    if (!otp) throw new Error(`Missing OTP in Mailpit body for ${email}`);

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

    const body = loginRes.body as { accessToken: string; user: { id: string } };
    return { id: body.user.id, email, accessToken: body.accessToken };
  };

  const createSyntheticAdminAndLogin = async (
    ip: string,
  ): Promise<{ id: string; email: string; accessToken: string }> => {
    const email = makeEmail('p6.admin');
    const password = 'AdminPhase06Pass#2026';
    const passwordHash = await passwordService.hashPassword(password);

    const admin = await prisma.user.create({
      data: {
        email,
        passwordHash,
        role: UserRole.admin,
        fullName: 'Synthetic Admin Reviewer',
        status: UserStatus.active,
        emailVerifiedAt: new Date(),
      },
    });

    const loginRes = await request(httpServer)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', ip)
      .send({ email, password })
      .expect(200);

    return {
      id: admin.id,
      email,
      accessToken: (loginRes.body as { accessToken: string }).accessToken,
    };
  };

  const makeSyntheticPdf = (label: string): Buffer =>
    Buffer.from(
      `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Title (${label}) >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`,
      'latin1',
    );

  const makeSyntheticIdJpegWithExif = async (): Promise<Buffer> =>
    sharp({
      create: { width: 40, height: 40, channels: 3, background: { r: 20, g: 80, b: 160 } },
    })
      .withMetadata({
        exif: {
          IFD0: {
            Make: 'SyntheticScanner',
            Artist: 'NAT-ID-29901010101234',
          },
        },
      })
      .jpeg({ quality: 90 })
      .toBuffer();

  const makeSyntheticIdPng = async (): Promise<Buffer> =>
    sharp({
      create: {
        width: 40,
        height: 40,
        channels: 4,
        background: { r: 30, g: 160, b: 90, alpha: 1 },
      },
    })
      .png()
      .toBuffer();

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.ARGON2_MEMORY_COST_KIB = '16384';
    process.env.ARGON2_TIME_COST = '2';

    if (!process.env.JWT_ACCESS_SECRET || process.env.JWT_ACCESS_SECRET.length < 32) {
      process.env.JWT_ACCESS_SECRET = `synthetic_p6_access_secret_${randomUUID()}`;
    }
    if (!process.env.JWT_REFRESH_SECRET || process.env.JWT_REFRESH_SECRET.length < 32) {
      process.env.JWT_REFRESH_SECRET = `synthetic_p6_refresh_secret_${randomUUID()}`;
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
      controllers: [TestVerificationGuardProbeController],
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
    storageService = moduleFixture.get<StorageService>(StorageService);
    passwordService = moduleFixture.get<PasswordService>(PasswordService);

    await redis.clearTestRateLimitKeys();
  });

  afterAll(async () => {
    try {
      for (const key of uploadedStorageKeys) {
        await storageService.deleteObject(key).catch(() => undefined);
      }

      if (trackedEmails.length > 0) {
        const users = await prisma.user.findMany({
          where: { email: { in: trackedEmails } },
          select: { id: true },
        });
        const userIds = users.map((u) => u.id);
        if (userIds.length > 0) {
          await prisma.doctorDocument.deleteMany({
            where: { doctorId: { in: userIds } },
          });
          await prisma.doctorProfile.deleteMany({
            where: { userId: { in: userIds } },
          });
          await prisma.subscription.deleteMany({
            where: { userId: { in: userIds } },
          });
          await prisma.auditLog.deleteMany({
            where: {
              OR: [{ actorId: { in: userIds } }, { targetId: { in: userIds } }],
            },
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

  it('1. validates RBAC, file signatures, PDF structure, EXIF stripping, replacement cleanup, incomplete rejection, and duplicate submission prevention', async () => {
    const patient = await registerVerifyAndLogin('patient', '10.60.1.1', 'Patient GuardCheck');
    const doctor = await registerVerifyAndLogin('doctor', '10.60.1.2', 'Dr. Nadia Verification');
    const otherDoctor = await registerVerifyAndLogin('doctor', '10.60.1.3', 'Dr. Other Peer');

    // Unauthenticated & patient blocked from verification endpoints
    await request(httpServer).get('/api/v1/doctors/me/verification').expect(401);
    await request(httpServer)
      .get('/api/v1/doctors/me/verification')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .expect(403);

    // Initial verification state: pending, unsubmitted, incomplete
    const initialStatus = await request(httpServer)
      .get('/api/v1/doctors/me/verification')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .expect(200);

    expect(initialStatus.body).toMatchObject({
      verificationStatus: DoctorVerificationStatus.pending,
      verificationSubmittedAt: null,
      isApplicationComplete: false,
      canSubmit: false,
      canResubmit: false,
      canUploadDocuments: true,
    });

    // Reject spoofed EXE masquerading as PDF
    await request(httpServer)
      .post('/api/v1/doctors/me/documents')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .field('docType', DoctorDocumentType.medical_license)
      .attach('file', Buffer.from('MZ\x90\x00fake-executable'), {
        filename: 'license.pdf',
        contentType: 'application/pdf',
      })
      .expect(400);

    // Reject PDF containing active JavaScript payload
    await request(httpServer)
      .post('/api/v1/doctors/me/documents')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .field('docType', DoctorDocumentType.medical_license)
      .attach(
        'file',
        Buffer.from(
          '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /OpenAction 2 0 R /JS (app.alert(1)) >>\nendobj\n%%EOF\n',
          'latin1',
        ),
        { filename: 'malicious.pdf', contentType: 'application/pdf' },
      )
      .expect(400);

    // Reject invalid docType enum
    await request(httpServer)
      .post('/api/v1/doctors/me/documents')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .field('docType', 'random_doc_type')
      .attach('file', makeSyntheticPdf('Fake'), {
        filename: 'doc.pdf',
        contentType: 'application/pdf',
      })
      .expect(400);

    // Upload valid synthetic medical_license PDF, national_id JPEG (with EXIF), and specialty_certificate PDF
    const licenseUpload = await request(httpServer)
      .post('/api/v1/doctors/me/documents')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .field('docType', DoctorDocumentType.medical_license)
      .attach('file', makeSyntheticPdf('Synthetic Medical License 001'), {
        filename: 'medical_license.pdf',
        contentType: 'application/pdf',
      })
      .expect(200);

    expect(licenseUpload.body).toMatchObject({
      docType: DoctorDocumentType.medical_license,
      mimeType: 'application/pdf',
      status: DocumentVerificationStatus.pending,
      malwareScanStatus: 'scanner_not_configured',
    });

    const idJpeg = await makeSyntheticIdJpegWithExif();
    await request(httpServer)
      .post('/api/v1/doctors/me/documents')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .field('docType', DoctorDocumentType.national_id)
      .attach('file', idJpeg, {
        filename: 'national_id.jpg',
        contentType: 'image/jpeg',
      })
      .expect(200);

    await request(httpServer)
      .post('/api/v1/doctors/me/documents')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .field('docType', DoctorDocumentType.specialty_certificate)
      .attach('file', makeSyntheticPdf('Synthetic Specialty Cert 001'), {
        filename: 'specialty_certificate.pdf',
        contentType: 'application/pdf',
      })
      .expect(200);

    // Track storage keys from DB for cleanup & replace verification
    const uploadedDocs = await prisma.doctorDocument.findMany({
      where: { doctorId: doctor.id },
      select: { docType: true, fileUrl: true },
    });
    const oldIdStorageKey = uploadedDocs.find(
      (d) => d.docType === DoctorDocumentType.national_id,
    )?.fileUrl;
    expect(oldIdStorageKey).toBeDefined();
    uploadedDocs.forEach((d) => uploadedStorageKeys.push(d.fileUrl));

    // Confirm EXIF stripped from uploaded National ID via authorized presigned download
    const idDownloadRes = await request(httpServer)
      .get(`/api/v1/doctors/me/documents/${DoctorDocumentType.national_id}/download`)
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .expect(200);
    const idFetch = await fetch((idDownloadRes.body as { presignedUrl: string }).presignedUrl);
    expect(idFetch.status).toBe(200);
    const idMeta = await sharp(Buffer.from(await idFetch.arrayBuffer())).metadata();
    expect(idMeta.exif).toBeUndefined();

    // Cross-doctor isolation: otherDoctor cannot download doctor's documents (receives 404 for own empty slot)
    await request(httpServer)
      .get(`/api/v1/doctors/me/documents/${DoctorDocumentType.national_id}/download`)
      .set('Authorization', `Bearer ${otherDoctor.accessToken}`)
      .expect(404);

    // Replace national_id with PNG and confirm previous JPEG MinIO object is deleted
    const replacementPng = await makeSyntheticIdPng();
    await request(httpServer)
      .post('/api/v1/doctors/me/documents')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .field('docType', DoctorDocumentType.national_id)
      .attach('file', replacementPng, {
        filename: 'national_id_clean.png',
        contentType: 'image/png',
      })
      .expect(200);

    const newIdDoc = await prisma.doctorDocument.findUniqueOrThrow({
      where: {
        doctorId_docType: { doctorId: doctor.id, docType: DoctorDocumentType.national_id },
      },
    });
    uploadedStorageKeys.push(newIdDoc.fileUrl);
    expect(newIdDoc.fileUrl).not.toBe(oldIdStorageKey);
    expect(await storageService.objectExists(oldIdStorageKey!)).toBe(false);
    expect(await storageService.objectExists(newIdDoc.fileUrl)).toBe(true);

    // Incomplete application submission MUST fail because medicalDegree/university/licenseNumber are still missing
    await request(httpServer)
      .post('/api/v1/doctors/me/verification/submit')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .expect(400);

    // Complete professional profile (mass assignment attempt fails cleanly)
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
        specialty: 'Dermatology',
        yearsExperience: 7,
        medicalDegree: 'MSc Dermatology',
        university: 'Ain Shams University',
        licenseNumber: 'SYNTH-LIC-6001',
        licenseExpiresAt: '2029-12-31',
        clinicName: 'Heliopolis Nail Clinic',
        clinicCity: 'Cairo',
        clinicAddress: '50 El Merghany St, Heliopolis',
      })
      .expect(200);

    // Submit complete verification application (200)
    const submitRes = await request(httpServer)
      .post('/api/v1/doctors/me/verification/submit')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .expect(200);

    expect(submitRes.body).toMatchObject({
      verificationStatus: DoctorVerificationStatus.pending,
      isApplicationComplete: true,
      canSubmit: false,
      canResubmit: false,
    });
    expect(
      (submitRes.body as { verificationSubmittedAt: string | null }).verificationSubmittedAt,
    ).not.toBeNull();

    // Verify Mailpit received submission email
    const submitMail = await readLatestMessageFromMailpit(doctor.email, 'submitted');
    expect(submitMail.Text).toContain('received your verification application');

    // Duplicate submission rejected (409)
    await request(httpServer)
      .post('/api/v1/doctors/me/verification/submit')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .expect(409);

    // Doctor cannot self-approve via admin route (403)
    await request(httpServer)
      .post(`/api/v1/admin/doctors/${doctor.id}/verify`)
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .send({ decision: 'approve' })
      .expect(403);
  });

  type ReviewParticipant = Awaited<ReturnType<typeof registerVerifyAndLogin>>;
  let admin: ReviewParticipant, patient: ReviewParticipant;
  let doctor: ReviewParticipant, unsubmittedDoctor: ReviewParticipant;
  beforeAll(async () => {
    [admin, patient] = await Promise.all([
      createSyntheticAdminAndLogin('10.60.2.1'),
      registerVerifyAndLogin('patient', '10.60.2.2', 'Directory Seeker'),
    ]);
    [doctor, unsubmittedDoctor] = await Promise.all([
      registerVerifyAndLogin('doctor', '10.60.2.3', 'Dr. Sami Lifecycle'),
      registerVerifyAndLogin('doctor', '10.60.2.4', 'Dr. Unsubmitted Draft'),
    ]);
  });

  it('2. executes full Admin review lifecycle: reject -> doc replacement -> resubmit -> concurrent review conflict -> approve -> directory & revocation', async () => {
    // Create Pro plan & attach to doctor so verification alone controls directory visibility
    const planCode = `naillix_pro_p6_${randomUUID().slice(0, 6)}`;
    const plan = await prisma.plan.create({
      data: {
        code: planCode,
        nameEn: 'Naillix Pro Phase 06 Test',
        nameAr: 'نيليكس برو اختبار 6',
        targetRole: UserRole.doctor,
        billingInterval: PlanBillingInterval.monthly,
        priceEgp: new Prisma.Decimal('599.00'),
        isActive: true,
      },
    });
    createdPlanIds.push(plan.id);
    await prisma.subscription.create({
      data: {
        userId: doctor.id,
        planId: plan.id,
        planCode,
        status: SubscriptionStatus.active,
        currentPeriodStart: new Date(),
        currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      },
    });

    // Complete profile + upload all 3 docs + submit
    await request(httpServer)
      .put('/api/v1/doctors/me')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .send({
        specialty: 'Dermatology',
        yearsExperience: 9,
        medicalDegree: 'MD Dermatology',
        university: 'Cairo University',
        licenseNumber: 'SYNTH-LIC-6002',
        licenseExpiresAt: '2029-10-01',
        clinicName: 'Dokki Skin Center',
        clinicCity: 'Giza',
        clinicAddress: '20 Mossadak St, Dokki',
      })
      .expect(200);

    await request(httpServer)
      .post('/api/v1/doctors/me/documents')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .field('docType', DoctorDocumentType.medical_license)
      .attach('file', makeSyntheticPdf('License 6002'), {
        filename: 'lic.pdf',
        contentType: 'application/pdf',
      })
      .expect(200);

    await request(httpServer)
      .post('/api/v1/doctors/me/documents')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .field('docType', DoctorDocumentType.national_id)
      .attach('file', await makeSyntheticIdJpegWithExif(), {
        filename: 'id.jpg',
        contentType: 'image/jpeg',
      })
      .expect(200);

    await request(httpServer)
      .post('/api/v1/doctors/me/documents')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .field('docType', DoctorDocumentType.specialty_certificate)
      .attach('file', makeSyntheticPdf('Spec Cert 6002'), {
        filename: 'cert.pdf',
        contentType: 'application/pdf',
      })
      .expect(200);

    const docRows = await prisma.doctorDocument.findMany({ where: { doctorId: doctor.id } });
    docRows.forEach((d) => uploadedStorageKeys.push(d.fileUrl));

    await request(httpServer)
      .post('/api/v1/doctors/me/verification/submit')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .expect(200);

    // Unverified doctor blocked by VerifiedDoctorGuard & excluded from directory
    await request(httpServer)
      .get('/api/v1/test-verification-probe/practice')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .expect(403);

    const dirBefore = await request(httpServer)
      .get('/api/v1/doctors?limit=50')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .expect(200);
    expect(
      (dirBefore.body as { items: Array<{ id: string }> }).items.map((d) => d.id),
    ).not.toContain(doctor.id);

    // Non-admin cannot access admin endpoints (403)
    await request(httpServer)
      .get('/api/v1/admin/doctors')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .expect(403);

    // Admin cannot approve unsubmitted/incomplete application (400)
    await request(httpServer)
      .post(`/api/v1/admin/doctors/${unsubmittedDoctor.id}/verify`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ decision: 'approve' })
      .expect(400);

    // Admin lists, filters, and searches submitted applications
    const adminListRes = await request(httpServer)
      .get('/api/v1/admin/doctors?submittedOnly=true&status=pending&q=Sami&page=1&limit=10')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    const adminItems = (adminListRes.body as { items: Array<{ doctorId: string }> }).items;
    expect(adminItems.map((i) => i.doctorId)).toContain(doctor.id);
    expect(adminItems.map((i) => i.doctorId)).not.toContain(unsubmittedDoctor.id);

    // Admin inspects application detail (never leaks payoutBankIbanEnc or raw S3 key)
    const detailRes = await request(httpServer)
      .get(`/api/v1/admin/doctors/${doctor.id}`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    expect(detailRes.body).toMatchObject({
      doctorId: doctor.id,
      verificationStatus: DoctorVerificationStatus.pending,
      isApplicationComplete: true,
    });
    expect(JSON.stringify(detailRes.body)).not.toContain('payoutBankIbanEnc');
    expect(JSON.stringify(detailRes.body)).not.toContain('verification-docs/');

    // Admin generates attachment presigned URL for National ID & records audit log
    const idDocRecord = docRows.find((d) => d.docType === DoctorDocumentType.national_id)!;
    const adminDownloadRes = await request(httpServer)
      .get(`/api/v1/admin/doctors/${doctor.id}/documents/${idDocRecord.id}/download`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    const adminFetch = await fetch(
      (adminDownloadRes.body as { presignedUrl: string }).presignedUrl,
    );
    expect(adminFetch.status).toBe(200);
    expect(adminFetch.headers.get('content-disposition')).toContain('attachment');

    const adminAccessAudit = await prisma.auditLog.findFirst({
      where: {
        actorId: admin.id,
        targetId: doctor.id,
        action: 'admin.verification_document_accessed',
      },
    });
    expect(adminAccessAudit).not.toBeNull();
    expect(JSON.stringify(adminAccessAudit?.metadata ?? {})).not.toContain('X-Amz-Signature');

    // Admin rejects application with specific rejectedDocTypes & reason
    const rejectRes = await request(httpServer)
      .post(`/api/v1/admin/doctors/${doctor.id}/verify`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        decision: 'reject',
        reason: 'National ID corner cropped; upload clear full copy.',
        rejectedDocTypes: [DoctorDocumentType.national_id],
      })
      .expect(200);

    expect(rejectRes.body).toMatchObject({
      verificationStatus: DoctorVerificationStatus.rejected,
      verifiedAt: null,
      rejectedDocTypes: [DoctorDocumentType.national_id],
    });

    const rejectMail = await readLatestMessageFromMailpit(
      doctor.email,
      'Update on your doctor verification',
    );
    expect(rejectMail.Text).toContain('National ID corner cropped');

    // Doctor cannot resubmit before replacing rejected National ID (400)
    await request(httpServer)
      .post('/api/v1/doctors/me/verification/resubmit')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .expect(400);

    // Doctor replaces rejected National ID & resubmits
    await request(httpServer)
      .post('/api/v1/doctors/me/documents')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .field('docType', DoctorDocumentType.national_id)
      .attach('file', await makeSyntheticIdPng(), {
        filename: 'clear_id.png',
        contentType: 'image/png',
      })
      .expect(200);

    const newIdDocRow = await prisma.doctorDocument.findUniqueOrThrow({
      where: { doctorId_docType: { doctorId: doctor.id, docType: DoctorDocumentType.national_id } },
    });
    uploadedStorageKeys.push(newIdDocRow.fileUrl);

    const resubmitRes = await request(httpServer)
      .post('/api/v1/doctors/me/verification/resubmit')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .expect(200);
    expect(resubmitRes.body).toMatchObject({
      verificationStatus: DoctorVerificationStatus.pending,
      rejectedDocTypes: [],
    });

    // Concurrent admin review race: 1 succeeds (200) and 1 fails (409 Conflict)
    const [raceA, raceB] = await Promise.all([
      request(httpServer)
        .post(`/api/v1/admin/doctors/${doctor.id}/verify`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({
          decision: 'approve',
          checklist: {
            licenseMatchesRegistry: true,
            identityMatchesNationalId: true,
            specialtyCertificateValid: true,
          },
        }),
      request(httpServer)
        .post(`/api/v1/admin/doctors/${doctor.id}/verify`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({
          decision: 'request_changes',
          reason: 'Conflicting simultaneous review test',
        }),
    ]);

    const raceStatuses = [raceA.status, raceB.status].sort((a, b) => a - b);
    expect(raceStatuses).toEqual([200, 409]);

    // Ensure doctor ends up verified cleanly (if request_changes won race, approve cleanly after resubmitting/transitioning)
    const currentAfterRace = await prisma.doctorProfile.findUniqueOrThrow({
      where: { userId: doctor.id },
    });
    if (currentAfterRace.verificationStatus !== DoctorVerificationStatus.verified) {
      await request(httpServer)
        .post(`/api/v1/admin/doctors/${doctor.id}/verify`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ decision: 'approve' })
        .expect(200);
    }

    // Duplicate approval rejected cleanly (409 ALREADY_VERIFIED)
    await request(httpServer)
      .post(`/api/v1/admin/doctors/${doctor.id}/verify`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ decision: 'approve' })
      .expect(409);

    // Verified doctor cannot modify uploaded docs directly (409)
    await request(httpServer)
      .post('/api/v1/doctors/me/documents')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .field('docType', DoctorDocumentType.medical_license)
      .attach('file', makeSyntheticPdf('Swap Attempt'), {
        filename: 'swap.pdf',
        contentType: 'application/pdf',
      })
      .expect(409);

    // Verified doctor now passes VerifiedDoctorGuard & appears in directory
    await request(httpServer)
      .get('/api/v1/test-verification-probe/practice')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .expect(200);

    const dirVerified = await request(httpServer)
      .get('/api/v1/doctors?limit=50')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .expect(200);
    expect((dirVerified.body as { items: Array<{ id: string }> }).items.map((d) => d.id)).toContain(
      doctor.id,
    );

    const approvalMail = await readLatestMessageFromMailpit(doctor.email, 'approved');
    expect(approvalMail.Text).toContain('verified and approved');

    // Revoking verification removes directory access & blocks VerifiedDoctorGuard immediately
    await request(httpServer)
      .post(`/api/v1/admin/doctors/${doctor.id}/verify`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({
        decision: 'request_changes',
        reason: 'License renewal overdue; verification paused.',
      })
      .expect(200);

    await request(httpServer)
      .get('/api/v1/test-verification-probe/practice')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .expect(403);

    await request(httpServer)
      .get(`/api/v1/doctors/${doctor.id}`)
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .expect(404);

    // Verification history contains complete chronological trail
    const historyRes = await request(httpServer)
      .get(`/api/v1/admin/doctors/${doctor.id}/verification-history`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .expect(200);
    const actions = (historyRes.body as Array<{ action: string }>).map((h) => h.action);
    expect(actions).toContain('doctors.verification_submitted');
    expect(actions).toContain('admin.doctor_verification_rejected');
    expect(actions).toContain('doctors.verification_resubmitted');
    expect(actions).toContain('admin.doctor_verification_changes_requested');
  });
});
