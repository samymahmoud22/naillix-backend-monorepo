import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { LocaleCode, UserRole, UserStatus } from '@prisma/client';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { sanitizeAuditMetadata, sanitizeCsvCell } from './admin-audit.service';
import { AdminDashboardService } from './admin-dashboard.service';
import { AdminPermission, AdminPermissionsService } from './admin-permissions';

describe('AdminPermissionsService & Admin Security Utilities (unit)', () => {
  const makeService = (
    assignments: Array<{ revokedAt: Date | null; role: { code: string; permissions: string[] } }>,
  ) => {
    const prismaMock = {
      adminRoleAssignment: {
        findMany: jest.fn().mockResolvedValue(assignments),
      },
    } as unknown as PrismaService;
    return new AdminPermissionsService(prismaMock);
  };

  it('resolves exact least-privilege permissions for assigned roles', async () => {
    const svc = makeService([
      {
        revokedAt: null,
        role: {
          code: 'operational_support',
          permissions: [AdminPermission.DASHBOARD_READ, AdminPermission.PATIENTS_READ],
        },
      },
    ]);
    const access = await svc.resolveAccess('admin-1');
    expect(access.isBootstrapAdmin).toBe(false);
    expect(access.isSuperAdmin).toBe(false);
    expect(access.permissions.has(AdminPermission.DASHBOARD_READ)).toBe(true);
    expect(access.permissions.has(AdminPermission.PAYMENTS_REFUND)).toBe(false);
  });

  it('enforces immediate zero permissions when all role assignments are revoked', async () => {
    const svc = makeService([
      {
        revokedAt: new Date(),
        role: {
          code: 'verification_admin',
          permissions: [AdminPermission.VERIFICATION_DECIDE],
        },
      },
    ]);
    const access = await svc.resolveAccess('admin-revoked');
    expect(access.roles).toEqual([]);
    expect(access.permissions.size).toBe(0);
    await expect(
      svc.assertPermissions(
        {
          id: 'admin-revoked',
          email: 'revoked@naillix.test',
          fullName: 'Revoked Admin',
          role: UserRole.admin,
          status: UserStatus.active,
          locale: LocaleCode.en,
          timezone: 'Africa/Cairo',
          emailVerifiedAt: new Date(),
          sessionId: 's1',
          jti: 'j1',
          tokenIssuedAtSec: 1,
          tokenExpiresAtSec: 9999999999,
        },
        [AdminPermission.DASHBOARD_READ],
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('prevents non-super-admin delegation of permissions outside own scope', () => {
    const svc = makeService([]);
    expect(() =>
      svc.assertWithinDelegationScope(
        {
          roles: ['user_admin'],
          permissions: new Set([AdminPermission.DASHBOARD_READ, AdminPermission.PATIENTS_READ]),
          isBootstrapAdmin: false,
          isSuperAdmin: false,
        },
        [AdminPermission.PAYMENTS_REFUND],
      ),
    ).toThrow(ForbiddenException);
  });

  it('neutralizes CSV formula injection characters (=, +, -, @, tab, CR)', () => {
    expect(sanitizeCsvCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    expect(sanitizeCsvCell('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)");
    expect(sanitizeCsvCell('-2+3')).toBe("'-2+3");
    expect(sanitizeCsvCell('@HYPERLINK("http://evil")')).toBe('"\'@HYPERLINK(""http://evil"")"');
    expect(sanitizeCsvCell('\t=1+1')).toBe("'\t=1+1");
    expect(sanitizeCsvCell('Normal Name')).toBe('Normal Name');
  });

  it('redacts sensitive secrets, credentials, IBANs, presigned URLs, and PHI from audit metadata', () => {
    const sanitized = sanitizeAuditMetadata({
      reason: 'Policy review',
      passwordHash: '$argon2id$secret',
      otp: '123456',
      iban: 'EG380019000500000000263180002',
      diagnosis: 'Onychomycosis',
      clinicalNotes: 'Private clinical text',
      messageBody: 'Private chat text',
      nested: {
        url: 'https://minio.local/bucket/doc.pdf?X-Amz-Signature=deadbeef',
        refreshToken: 'secret-rt',
      },
    });
    expect(sanitized.reason).toBe('Policy review');
    expect(sanitized.passwordHash).toBe('[REDACTED]');
    expect(sanitized.otp).toBe('[REDACTED]');
    expect(sanitized.iban).toBe('[REDACTED]');
    expect(sanitized.diagnosis).toBe('[REDACTED]');
    expect(sanitized.clinicalNotes).toBe('[REDACTED]');
    expect(sanitized.messageBody).toBe('[REDACTED]');
    expect((sanitized.nested as Record<string, unknown>).url).toBe('[REDACTED_URL]');
    expect((sanitized.nested as Record<string, unknown>).refreshToken).toBe('[REDACTED]');
  });

  it('rejects unbounded or reversed date windows on dashboard queries', () => {
    const dashboard = new AdminDashboardService({} as unknown as PrismaService);
    expect(() =>
      dashboard.resolveBoundedWindow({
        from: '2026-10-01T00:00:00.000Z',
        to: '2026-09-01T00:00:00.000Z',
      }),
    ).toThrow(BadRequestException);
    expect(() =>
      dashboard.resolveBoundedWindow({
        from: '2024-01-01T00:00:00.000Z',
        to: '2026-12-01T00:00:00.000Z',
      }),
    ).toThrow(BadRequestException);
  });
});
