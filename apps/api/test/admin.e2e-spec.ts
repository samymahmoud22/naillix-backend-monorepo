import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  ConsultationStatus,
  ConsultationType,
  DoctorVerificationStatus,
  PaymentEntityType,
  PaymentStatus,
  ScanProcessingState,
  UserRole,
  UserStatus,
} from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { PasswordService } from '../src/modules/auth/password.service';

jest.setTimeout(60000);

interface MailpitSearch {
  messages?: Array<{ ID: string; Subject?: string }>;
}

describe('Phase 15 — Admin Dashboard, Granular RBAC, Invitations, Privacy & Exports (e2e)', () => {
  let app: INestApplication;
  let httpServer: Server;
  let prisma: PrismaService;
  let passwordService: PasswordService;
  const createdUserIds: string[] = [];
  const createdConsultationIds: string[] = [];
  const createdScanIds: string[] = [];
  const createdInvitationIds: string[] = [];

  const createVerifiedUserAndLogin = async (
    role: UserRole,
    fullName: string,
    adminRoleCode?: string,
  ): Promise<{ id: string; email: string; accessToken: string }> => {
    const email = `p15.e2e.${role}.${randomUUID().slice(0, 8)}@naillix.test`;
    const password = 'AdminPhase15#Strong2026';
    const passwordHash = await passwordService.hashPassword(password);
    const user = await prisma.user.create({
      data: {
        email,
        fullName,
        role,
        status: UserStatus.active,
        passwordHash,
        emailVerifiedAt: new Date(),
      },
    });
    createdUserIds.push(user.id);
    await prisma.notificationPreference.create({ data: { userId: user.id } });

    if (role === UserRole.doctor) {
      await prisma.doctorProfile.create({
        data: {
          userId: user.id,
          specialty: 'Dermatology',
          verificationStatus: DoctorVerificationStatus.pending,
          verificationSubmittedAt: new Date(),
        },
      });
    }

    if (role === UserRole.admin && adminRoleCode) {
      const adminRole = await prisma.adminRole.findUniqueOrThrow({
        where: { code: adminRoleCode },
      });
      await prisma.adminRoleAssignment.create({
        data: { userId: user.id, roleId: adminRole.id },
      });
    }

    const loginRes = await request(httpServer)
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);

    return {
      id: user.id,
      email,
      accessToken: (loginRes.body as { accessToken: string }).accessToken,
    };
  };

  const fetchLatestMailpitText = async (email: string): Promise<string> => {
    const port = process.env.MAILPIT_UI_PORT ?? '8025';
    for (let i = 0; i < 20; i += 1) {
      const res = await fetch(
        `http://localhost:${port}/api/v1/search?query=${encodeURIComponent(email)}`,
      );
      if (res.ok) {
        const data = (await res.json()) as MailpitSearch;
        const msg = data.messages?.[0];
        if (msg) {
          const detail = await fetch(`http://localhost:${port}/api/v1/message/${msg.ID}`);
          const body = (await detail.json()) as { Text?: string };
          if (body.Text) return body.Text;
        }
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error(`No Mailpit message received for ${email}`);
  };

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.ARGON2_MEMORY_COST_KIB = '16384';
    process.env.ARGON2_TIME_COST = '2';

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    httpServer = app.getHttpServer() as Server;
    prisma = moduleRef.get(PrismaService);
    passwordService = moduleRef.get(PasswordService);
  });

  afterAll(async () => {
    try {
      if (createdInvitationIds.length > 0) {
        await prisma.adminInvitation.deleteMany({ where: { id: { in: createdInvitationIds } } });
      }
      if (createdConsultationIds.length > 0) {
        await prisma.consultation.deleteMany({ where: { id: { in: createdConsultationIds } } });
      }
      if (createdScanIds.length > 0) {
        await prisma.nailScan.deleteMany({ where: { id: { in: createdScanIds } } });
      }
      if (createdUserIds.length > 0) {
        await prisma.accountStatusHistory.deleteMany({
          where: {
            OR: [{ userId: { in: createdUserIds } }, { actorId: { in: createdUserIds } }],
          },
        });
        await prisma.payment.deleteMany({ where: { userId: { in: createdUserIds } } });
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

  it('1. enforces role-based access, least-privilege admin separation, and medical/financial privacy', async () => {
    const patient = await createVerifiedUserAndLogin(UserRole.patient, '=HYPERLINK("bad") Patient');
    const doctor = await createVerifiedUserAndLogin(UserRole.doctor, 'Dr. Phase15 Synthetic');
    const superAdmin = await createVerifiedUserAndLogin(
      UserRole.admin,
      'Super Admin',
      'super_admin',
    );
    const supportAdmin = await createVerifiedUserAndLogin(
      UserRole.admin,
      'Support Admin',
      'operational_support',
    );
    const finReviewer = await createVerifiedUserAndLogin(
      UserRole.admin,
      'Finance Reviewer',
      'financial_reviewer',
    );
    const verifyAdmin = await createVerifiedUserAndLogin(
      UserRole.admin,
      'Verification Admin',
      'verification_admin',
    );

    // Seed synthetic clinical scan + consultation + verified payment
    const scan = await prisma.nailScan.create({
      data: {
        patientId: patient.id,
        processingState: ScanProcessingState.completed,
        aiConfidence: 91.5,
        aiFindings: [{ condition: 'SECRET_PHI_CONDITION' }],
        processedAt: new Date(),
      },
    });
    createdScanIds.push(scan.id);

    const consult = await prisma.consultation.create({
      data: {
        patientId: patient.id,
        doctorId: doctor.id,
        type: ConsultationType.video,
        status: ConsultationStatus.scheduled,
        scheduledAt: new Date(Date.now() + 3600_000),
        feeEgp: 300,
        videoRoomId: `secret-room-${randomUUID().slice(0, 6)}`,
      },
    });
    createdConsultationIds.push(consult.id);

    const paymentRef = `NLX-P15-E2E-${randomUUID().slice(0, 6)}`;
    await prisma.payment.create({
      data: {
        referenceCode: paymentRef,
        userId: patient.id,
        entityType: PaymentEntityType.consultation,
        entityId: consult.id,
        amountEgp: 300,
        method: 'bank_card',
        status: PaymentStatus.successful,
        verifiedAt: new Date(),
      },
    });

    // Patient & Doctor rejected (403)
    await request(httpServer)
      .get('/api/v1/admin/dashboard')
      .set('Authorization', `Bearer ${patient.accessToken}`)
      .expect(403);
    await request(httpServer)
      .get('/api/v1/admin/dashboard')
      .set('Authorization', `Bearer ${doctor.accessToken}`)
      .expect(403);

    // Super admin retrieves operational + financial dashboard + system health
    const dashRes = await request(httpServer)
      .get('/api/v1/admin/dashboard')
      .set('Authorization', `Bearer ${superAdmin.accessToken}`)
      .expect(200);
    expect(dashRes.headers['cache-control']).toBe('private, no-store');
    expect((dashRes.body as { totalPatients: number }).totalPatients).toBeGreaterThanOrEqual(1);

    const healthRes = await request(httpServer)
      .get('/api/v1/admin/system/health')
      .set('Authorization', `Bearer ${superAdmin.accessToken}`)
      .expect(200);
    expect(JSON.stringify(healthRes.body)).not.toContain('postgres://');
    expect(JSON.stringify(healthRes.body)).not.toContain('JWT_ACCESS_SECRET');

    // Operational support sees dashboard + non-clinical patient/scan/consultation views,
    // but is DENIED financial dashboard, verification decisions, refunds, audit logs, and exports
    await request(httpServer)
      .get('/api/v1/admin/dashboard')
      .set('Authorization', `Bearer ${supportAdmin.accessToken}`)
      .expect(200);
    await request(httpServer)
      .get('/api/v1/admin/dashboard/financial')
      .set('Authorization', `Bearer ${supportAdmin.accessToken}`)
      .expect(403);
    await request(httpServer)
      .post(`/api/v1/admin/doctors/${doctor.id}/verify`)
      .set('Authorization', `Bearer ${supportAdmin.accessToken}`)
      .send({ decision: 'approve' })
      .expect(403);
    await request(httpServer)
      .get('/api/v1/admin/audit-logs')
      .set('Authorization', `Bearer ${supportAdmin.accessToken}`)
      .expect(403);
    await request(httpServer)
      .get('/api/v1/admin/exports/payments.csv')
      .set('Authorization', `Bearer ${supportAdmin.accessToken}`)
      .expect(403);

    // Medical privacy: patient detail, consultation detail, and scan ops omit PHI/notes/predictions/tokens
    const patDetail = await request(httpServer)
      .get(`/api/v1/admin/patients/${patient.id}`)
      .set('Authorization', `Bearer ${supportAdmin.accessToken}`)
      .expect(200);
    expect(JSON.stringify(patDetail.body)).not.toContain('SECRET_PHI_CONDITION');

    const scanOps = await request(httpServer)
      .get('/api/v1/admin/scans')
      .set('Authorization', `Bearer ${supportAdmin.accessToken}`)
      .expect(200);
    expect(JSON.stringify(scanOps.body)).not.toContain('SECRET_PHI_CONDITION');

    const consultOps = await request(httpServer)
      .get(`/api/v1/admin/consultations/${consult.id}`)
      .set('Authorization', `Bearer ${supportAdmin.accessToken}`)
      .expect(200);
    expect(JSON.stringify(consultOps.body)).not.toContain('secret-room-');

    // Financial reviewer reads financial dashboard & formula-sanitized CSV, but CANNOT refund or approve/payout settlements
    await request(httpServer)
      .get('/api/v1/admin/dashboard/financial')
      .set('Authorization', `Bearer ${finReviewer.accessToken}`)
      .expect(200);
    const csvRes = await request(httpServer)
      .get('/api/v1/admin/exports/payments.csv')
      .set('Authorization', `Bearer ${finReviewer.accessToken}`)
      .expect(200);
    expect(csvRes.text).toContain('\'=HYPERLINK(""bad"") Patient');
    await request(httpServer)
      .post(`/api/v1/admin/payments/${paymentRef}/refunds`)
      .set('Authorization', `Bearer ${finReviewer.accessToken}`)
      .send({ requestKey: randomUUID(), amountMinor: 100 })
      .expect(403);
    await request(httpServer)
      .post(`/api/v1/admin/settlements/${randomUUID()}/payout`)
      .set('Authorization', `Bearer ${finReviewer.accessToken}`)
      .send({})
      .expect(403);

    // Verification admin can read verification detail, but cannot access financial dashboard
    await request(httpServer)
      .get(`/api/v1/admin/doctors/${doctor.id}`)
      .set('Authorization', `Bearer ${verifyAdmin.accessToken}`)
      .expect(200);
    await request(httpServer)
      .get('/api/v1/admin/dashboard/financial')
      .set('Authorization', `Bearer ${verifyAdmin.accessToken}`)
      .expect(403);
  });

  it('2. executes live invitation flow, suspension with immediate session revocation, and immediate role revocation', async () => {
    const superAdmin = await createVerifiedUserAndLogin(
      UserRole.admin,
      'Super Admin Flow',
      'super_admin',
    );
    const targetPatient = await createVerifiedUserAndLogin(UserRole.patient, 'Patient To Suspend');

    // 1. Invite a restricted financial_reviewer via Mailpit
    const inviteeEmail = `p15.e2e.invited.${randomUUID().slice(0, 8)}@naillix.test`;
    const invRes = await request(httpServer)
      .post('/api/v1/admin/invitations')
      .set('Authorization', `Bearer ${superAdmin.accessToken}`)
      .send({
        email: inviteeEmail,
        targetUserRole: UserRole.admin,
        adminRoleCode: 'financial_reviewer',
      })
      .expect(201);
    const invId = (invRes.body as { id: string }).id;
    createdInvitationIds.push(invId);
    expect((invRes.body as Record<string, unknown>).token).toBeUndefined();

    const mailText = await fetchLatestMailpitText(inviteeEmail);
    const rawToken = /Token:\s+([a-f0-9]{64})/i.exec(mailText)![1];

    // 2. Accept invitation once
    const acceptRes = await request(httpServer)
      .post('/api/v1/admin/invitations/accept')
      .send({
        token: rawToken,
        fullName: 'Invited Finance Reviewer',
        password: 'InvitedStrong#Password2026',
      })
      .expect(201);
    const invitedUserId = (acceptRes.body as { user: { id: string } }).user.id;
    createdUserIds.push(invitedUserId);

    // 3. Replay rejected (409)
    await request(httpServer)
      .post('/api/v1/admin/invitations/accept')
      .send({
        token: rawToken,
        fullName: 'Replay Attempt',
        password: 'InvitedStrong#Password2026',
      })
      .expect(409);

    // 4. Invited admin logs in and accesses financial dashboard
    const invitedLogin = await request(httpServer)
      .post('/api/v1/auth/login')
      .send({ email: inviteeEmail, password: 'InvitedStrong#Password2026' })
      .expect(200);
    const invitedToken = (invitedLogin.body as { accessToken: string }).accessToken;

    await request(httpServer)
      .get('/api/v1/admin/dashboard/financial')
      .set('Authorization', `Bearer ${invitedToken}`)
      .expect(200);

    // 5. Revoke invited admin's role -> IMMEDIATELY blocked on next request without waiting for JWT expiry
    await request(httpServer)
      .post('/api/v1/admin/roles/revoke')
      .set('Authorization', `Bearer ${superAdmin.accessToken}`)
      .send({ userId: invitedUserId, roleCode: 'financial_reviewer' })
      .expect(200);

    await request(httpServer)
      .get('/api/v1/admin/dashboard/financial')
      .set('Authorization', `Bearer ${invitedToken}`)
      .expect(403);

    // 6. Suspend patient -> patient's existing JWT is immediately rejected (403) and audit/status history recorded
    await request(httpServer)
      .post(`/api/v1/admin/accounts/${targetPatient.id}/suspend`)
      .set('Authorization', `Bearer ${superAdmin.accessToken}`)
      .send({ reason: 'E2E compliance suspension test' })
      .expect(200);

    await request(httpServer)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${targetPatient.accessToken}`)
      .expect(403);

    const historyRes = await request(httpServer)
      .get(`/api/v1/admin/accounts/${targetPatient.id}/status-history`)
      .set('Authorization', `Bearer ${superAdmin.accessToken}`)
      .expect(200);
    expect((historyRes.body as { items: unknown[] }).items.length).toBeGreaterThanOrEqual(1);

    // 7. Audit logs contain the administrative actions & are read-only
    const auditRes = await request(httpServer)
      .get('/api/v1/admin/audit-logs?action=admin.account_suspended')
      .set('Authorization', `Bearer ${superAdmin.accessToken}`)
      .expect(200);
    expect(
      (auditRes.body as { items: Array<{ targetId: string }> }).items.some(
        (i) => i.targetId === targetPatient.id,
      ),
    ).toBe(true);
  });
});
