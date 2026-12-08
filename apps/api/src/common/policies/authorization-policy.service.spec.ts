import { ForbiddenException } from '@nestjs/common';
import { LocaleCode, UserRole, UserStatus } from '@prisma/client';
import type { AuthenticatedUser } from '../interfaces/authenticated-user.interface';
import { AuthorizationPolicyService, PermissionAction } from './authorization-policy.service';

describe('AuthorizationPolicyService (unit)', () => {
  const service = new AuthorizationPolicyService();

  const makeActor = (id: string, role: UserRole): AuthenticatedUser => ({
    id,
    email: `${role}.${id}@naillix.test`,
    fullName: `Synthetic ${role}`,
    role,
    status: UserStatus.active,
    locale: LocaleCode.en,
    timezone: 'Africa/Cairo',
    emailVerifiedAt: new Date(),
    sessionId: 'session-1',
    jti: 'jti-1',
    tokenIssuedAtSec: 1000,
    tokenExpiresAtSec: 1900,
  });

  it('enforces role capabilities matrix accurately without cross-role leakage', () => {
    const patient = makeActor('u-p1', UserRole.patient);
    const doctor = makeActor('u-d1', UserRole.doctor);
    const admin = makeActor('u-a1', UserRole.admin);

    expect(() =>
      service.assertPermission(patient, PermissionAction.PATIENT_PROFILE_MANAGE),
    ).not.toThrow();
    expect(() =>
      service.assertPermission(patient, PermissionAction.DOCTOR_CLINICAL_PRACTICE),
    ).toThrow(ForbiddenException);
    expect(() => service.assertPermission(patient, PermissionAction.ADMIN_MANAGE_PLATFORM)).toThrow(
      ForbiddenException,
    );

    expect(() =>
      service.assertPermission(doctor, PermissionAction.DOCTOR_CLINICAL_PRACTICE),
    ).not.toThrow();
    expect(() => service.assertPermission(doctor, PermissionAction.ADMIN_MANAGE_PLATFORM)).toThrow(
      ForbiddenException,
    );

    expect(() =>
      service.assertPermission(admin, PermissionAction.ADMIN_MANAGE_PLATFORM),
    ).not.toThrow();
  });

  it('blocks horizontal privilege escalation (IDOR / BOLA) via assertSelf and assertSelfOrAdmin', () => {
    const patient1 = makeActor('user-1', UserRole.patient);
    const admin = makeActor('admin-1', UserRole.admin);

    expect(() => service.assertSelf(patient1, 'user-1')).not.toThrow();
    expect(() => service.assertSelf(patient1, 'user-2')).toThrow(ForbiddenException);

    expect(() => service.assertSelfOrAdmin(patient1, 'user-2')).toThrow(ForbiddenException);
    expect(() => service.assertSelfOrAdmin(admin, 'user-2')).not.toThrow();
  });

  it('enforces shared resource participation checks', () => {
    const patient = makeActor('p-1', UserRole.patient);
    const doctor = makeActor('d-1', UserRole.doctor);
    const outsider = makeActor('p-2', UserRole.patient);

    expect(() => service.assertParticipant(patient, ['p-1', 'd-1'], 'consultation')).not.toThrow();
    expect(() => service.assertParticipant(doctor, ['p-1', 'd-1'], 'consultation')).not.toThrow();
    expect(() => service.assertParticipant(outsider, ['p-1', 'd-1'], 'consultation')).toThrow(
      ForbiddenException,
    );
  });
});
