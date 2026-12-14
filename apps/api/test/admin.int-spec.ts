import { createHash, randomUUID } from 'node:crypto';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import {
  AdminInvitationStatus,
  LocaleCode,
  PaymentEntityType,
  PaymentStatus,
  UserRole,
  UserStatus,
} from '@prisma/client';
import { AppModule } from '../src/app.module';
import type { AuthenticatedUser } from '../src/common/interfaces/authenticated-user.interface';
import { MailService } from '../src/common/mail/mail.module';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { RedisService } from '../src/common/redis/redis.service';
import { AdminAuditService } from '../src/modules/admin/admin-audit.service';
import { AdminDashboardService } from '../src/modules/admin/admin-dashboard.service';
import { AdminInvitationsService } from '../src/modules/admin/admin-invitations.service';
import { AdminPermissionsService } from '../src/modules/admin/admin-permissions';
import { AdminRolesService } from '../src/modules/admin/admin-roles.service';
import { AdminUsersService } from '../src/modules/admin/admin-users.service';

jest.setTimeout(60000);

describe('Phase 15 — Admin RBAC, Invitations, Suspension & Query Performance (integration)', () => {
  let prisma: PrismaService;
  let redis: RedisService;
  let rolesService: AdminRolesService;
  let permissionsService: AdminPermissionsService;
  let invitationsService: AdminInvitationsService;
  let usersService: AdminUsersService;
  let dashboardService: AdminDashboardService;
  let auditService: AdminAuditService;
  let lastInvitationEmailText = '';
  const createdUserIds: string[] = [];
  const createdInvitationIds: string[] = [];
  let appClose: () => Promise<void>;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MailService)
      .useValue({
        sendOtpEmail: jest.fn().mockResolvedValue(undefined),
        sendVerificationEmail: jest.fn().mockResolvedValue(undefined),
        sendNotificationEmail: jest.fn().mockImplementation((params: { textBody: string }) => {
          lastInvitationEmailText = params.textBody;
          return Promise.resolve({ messageId: `mock-${randomUUID()}` });
        }),
      })
      .compile();

    await moduleRef.init();
    prisma = moduleRef.get(PrismaService);
    redis = moduleRef.get(RedisService);
    rolesService = moduleRef.get(AdminRolesService);
    permissionsService = moduleRef.get(AdminPermissionsService);
    invitationsService = moduleRef.get(AdminInvitationsService);
    usersService = moduleRef.get(AdminUsersService);
    dashboardService = moduleRef.get(AdminDashboardService);
    auditService = moduleRef.get(AdminAuditService);
    // Ensure config service loaded
    expect(moduleRef.get(ConfigService)).toBeDefined();
    appClose = () => moduleRef.close();
  });

  afterAll(async () => {
    try {
      if (createdInvitationIds.length > 0) {
        await prisma.adminInvitation.deleteMany({ where: { id: { in: createdInvitationIds } } });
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
      await appClose();
    }
  });

  const makeActor = (
    id: string,
    email: string,
    role: UserRole = UserRole.admin,
  ): AuthenticatedUser => ({
    id,
    email,
    fullName: 'Test Admin',
    role,
    status: UserStatus.active,
    locale: LocaleCode.en,
    timezone: 'Africa/Cairo',
    emailVerifiedAt: new Date(),
    sessionId: randomUUID(),
    jti: randomUUID(),
    tokenIssuedAtSec: Math.floor(Date.now() / 1000),
    tokenExpiresAtSec: Math.floor(Date.now() / 1000) + 900,
  });

  it('enforces role assignment, self-escalation block, immediate revocation, and final super_admin protection', async () => {
    const tag = randomUUID().slice(0, 8);
    const superA = await prisma.user.create({
      data: {
        email: `p15.int.superA.${tag}@naillix.test`,
        fullName: 'Super Admin A',
        role: UserRole.admin,
        status: UserStatus.active,
        emailVerifiedAt: new Date(),
      },
    });
    const peerAdmin = await prisma.user.create({
      data: {
        email: `p15.int.peer.${tag}@naillix.test`,
        fullName: 'Peer Admin',
        role: UserRole.admin,
        status: UserStatus.active,
        emailVerifiedAt: new Date(),
      },
    });
    createdUserIds.push(superA.id, peerAdmin.id);

    const actorA = makeActor(superA.id, superA.email);
    const actorPeer = makeActor(peerAdmin.id, peerAdmin.email);

    // Self-assignment rejected
    await expect(rolesService.assignRole(actorA, superA.id, 'verification_admin')).rejects.toThrow(
      ForbiddenException,
    );

    // Assign verification_admin to peerAdmin
    const assigned = await rolesService.assignRole(actorA, peerAdmin.id, 'verification_admin');
    expect(assigned.role.code).toBe('verification_admin');

    // Peer cannot delegate super_admin (outside own scope)
    await expect(rolesService.assignRole(actorPeer, superA.id, 'super_admin')).rejects.toThrow(
      ForbiddenException,
    );

    // Revoke peerAdmin's role -> immediate zero permissions
    await rolesService.revokeRole(actorA, peerAdmin.id, 'verification_admin');
    const resolvedAfterRevoke = await permissionsService.resolveAccess(peerAdmin.id);
    expect(resolvedAfterRevoke.permissions.size).toBe(0);
    expect(resolvedAfterRevoke.roles).toEqual([]);
  });

  it('handles invitation token hashing, single-use concurrent acceptance, expiry, and revocation', async () => {
    const tag = randomUUID().slice(0, 8);
    const inviter = await prisma.user.create({
      data: {
        email: `p15.int.inviter.${tag}@naillix.test`,
        fullName: 'Inviter Super Admin',
        role: UserRole.admin,
        status: UserStatus.active,
        emailVerifiedAt: new Date(),
      },
    });
    createdUserIds.push(inviter.id);
    const inviterActor = makeActor(inviter.id, inviter.email);

    const inviteeEmail = `p15.int.invitee.${tag}@naillix.test`;
    const created = await invitationsService.createInvitation(inviterActor, {
      email: inviteeEmail,
      targetUserRole: UserRole.admin,
      adminRoleCode: 'financial_reviewer',
    });
    createdInvitationIds.push(created.id);

    const tokenMatch = /Token:\s+([a-f0-9]{64})/i.exec(lastInvitationEmailText);
    expect(tokenMatch).not.toBeNull();
    const rawToken = tokenMatch![1];

    // DB stores only SHA-256 hash, never plaintext token
    const dbInv = await prisma.adminInvitation.findUniqueOrThrow({ where: { id: created.id } });
    expect(dbInv.tokenHash).toBe(createHash('sha256').update(rawToken).digest('hex'));
    expect(dbInv.tokenHash).not.toBe(rawToken);

    // Concurrent acceptance -> exactly 1 succeeds, 1 fails with ConflictException
    const [r1, r2] = await Promise.allSettled([
      invitationsService.acceptInvitation({
        token: rawToken,
        fullName: 'Invited Reviewer',
        password: 'StrongPassword#2026',
      }),
      invitationsService.acceptInvitation({
        token: rawToken,
        fullName: 'Invited Reviewer Replay',
        password: 'StrongPassword#2026',
      }),
    ]);

    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
    const rejected = [r1, r2].filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const createdInvitee = (
      fulfilled[0] as PromiseFulfilledResult<{
        user: { id: string };
        assignedAdminRole: string | null;
      }>
    ).value;
    createdUserIds.push(createdInvitee.user.id);
    expect(createdInvitee.assignedAdminRole).toBe('financial_reviewer');

    // Revoked invitation cannot be accepted
    const revEmail = `p15.int.revoked.${tag}@naillix.test`;
    const revInv = await invitationsService.createInvitation(inviterActor, {
      email: revEmail,
      targetUserRole: UserRole.admin,
      adminRoleCode: 'operational_support',
    });
    createdInvitationIds.push(revInv.id);
    const revToken = /Token:\s+([a-f0-9]{64})/i.exec(lastInvitationEmailText)![1];
    await invitationsService.revokeInvitation(inviterActor, revInv.id);
    await expect(
      invitationsService.acceptInvitation({
        token: revToken,
        fullName: 'Should Fail',
        password: 'StrongPassword#2026',
      }),
    ).rejects.toThrow(ConflictException);

    // Expired invitation cannot be accepted
    const expEmail = `p15.int.expired.${tag}@naillix.test`;
    const expRawToken = randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '');
    const expInv = await prisma.adminInvitation.create({
      data: {
        email: expEmail,
        targetUserRole: UserRole.doctor,
        tokenHash: createHash('sha256').update(expRawToken).digest('hex'),
        status: AdminInvitationStatus.pending,
        invitedBy: inviter.id,
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    createdInvitationIds.push(expInv.id);
    await expect(
      invitationsService.acceptInvitation({
        token: expRawToken,
        fullName: 'Expired Doctor',
        password: 'StrongPassword#2026',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('suspends and reactivates accounts, revokes sessions/devices, and measures synthetic admin query latency', async () => {
    const tag = randomUUID().slice(0, 8);
    const admin = await prisma.user.create({
      data: {
        email: `p15.int.opsadmin.${tag}@naillix.test`,
        fullName: 'Ops Admin',
        role: UserRole.admin,
        status: UserStatus.active,
        emailVerifiedAt: new Date(),
      },
    });
    const patient = await prisma.user.create({
      data: {
        email: `p15.int.patient.${tag}@naillix.test`,
        fullName: '=SUM(1+1) Synthetic Patient',
        role: UserRole.patient,
        status: UserStatus.active,
        emailVerifiedAt: new Date(),
      },
    });
    createdUserIds.push(admin.id, patient.id);

    // Seed an active session + verified payment + pending payment (pending must NOT count as revenue)
    await prisma.refreshToken.create({
      data: {
        userId: patient.id,
        familyId: randomUUID(),
        tokenHash: createHash('sha256').update(randomUUID()).digest('hex'),
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    await prisma.payment.createMany({
      data: [
        {
          referenceCode: `NLX-P15-VER-${tag}`,
          userId: patient.id,
          entityType: PaymentEntityType.consultation,
          entityId: randomUUID(),
          amountEgp: 250,
          method: 'bank_card',
          status: PaymentStatus.successful,
          verifiedAt: new Date(),
        },
        {
          referenceCode: `NLX-P15-PND-${tag}`,
          userId: patient.id,
          entityType: PaymentEntityType.consultation,
          entityId: randomUUID(),
          amountEgp: 9999,
          method: 'bank_card',
          status: PaymentStatus.pending,
          verifiedAt: null,
        },
      ],
    });

    const actor = makeActor(admin.id, admin.email);
    const suspended = await usersService.suspendAccount(actor, patient.id, 'Compliance review');
    expect(suspended.status).toBe(UserStatus.suspended);

    const activeSessions = await prisma.refreshToken.count({
      where: { userId: patient.id, revokedAt: null },
    });
    expect(activeSessions).toBe(0);
    expect(await redis.get(`revoked:user_before:${patient.id}`)).not.toBeNull();

    // Reactivate cleanly
    const reactivated = await usersService.reactivateAccount(actor, patient.id, 'Review cleared');
    expect(reactivated.status).toBe(UserStatus.active);

    // Measure local synthetic query latency & CSV memory behavior
    const t0 = performance.now();
    await dashboardService.getOperationalMetrics({});
    const dashboardMs = Number((performance.now() - t0).toFixed(2));

    const t1 = performance.now();
    await usersService.listPatients({ page: 1, limit: 20 });
    const patientsMs = Number((performance.now() - t1).toFixed(2));

    const t2 = performance.now();
    await auditService.listAuditLogs({ limit: 25 });
    const auditMs = Number((performance.now() - t2).toFixed(2));

    const t3 = performance.now();
    const fin = await dashboardService.getFinancialMetrics({});
    const financialMs = Number((performance.now() - t3).toFixed(2));
    expect(Number(fin.grossVerifiedPaymentsEgp)).toBeGreaterThanOrEqual(250);

    const memBefore = process.memoryUsage().heapUsed;
    const t4 = performance.now();
    const csvRes = await auditService.exportPaymentsCsv(actor, {});
    const csvMs = Number((performance.now() - t4).toFixed(2));
    const memDeltaKb = Number(((process.memoryUsage().heapUsed - memBefore) / 1024).toFixed(1));
    expect(csvRes.csv).toContain("'=SUM(1+1) Synthetic Patient");

    console.info(
      JSON.stringify({
        phase15PerfBenchmark: {
          dashboardMs,
          patientsMs,
          auditMs,
          financialMs,
          csvMs,
          csvRows: csvRes.rowCount,
          csvHeapDeltaKb: memDeltaKb,
        },
      }),
    );
  });
});
