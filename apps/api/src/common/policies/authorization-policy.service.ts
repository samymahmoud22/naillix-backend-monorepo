import { ForbiddenException, Injectable } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import type { AuthenticatedUser } from '../interfaces/authenticated-user.interface';

/**
 * Explicit RBAC capability registry derived from approved Naillix documentation.
 * Used as a static policy reference without inventing a dynamic permissions DB table.
 */
export enum PermissionAction {
  USER_READ_SELF = 'user:read_self',
  USER_UPDATE_SELF = 'user:update_self',
  USER_DELETE_SELF = 'user:delete_self',
  PATIENT_PROFILE_MANAGE = 'patient:profile_manage',
  SCAN_CREATE_OWN = 'scan:create_own',
  DOCTOR_ONBOARD_SELF = 'doctor:onboard_self',
  DOCTOR_CLINICAL_PRACTICE = 'doctor:clinical_practice',
  CONSULTATION_PARTICIPATE = 'consultation:participate',
  ADMIN_MANAGE_PLATFORM = 'admin:manage_platform',
}

export const ROLE_PERMISSIONS_MATRIX: Readonly<Record<UserRole, readonly PermissionAction[]>> = {
  [UserRole.patient]: [
    PermissionAction.USER_READ_SELF,
    PermissionAction.USER_UPDATE_SELF,
    PermissionAction.USER_DELETE_SELF,
    PermissionAction.PATIENT_PROFILE_MANAGE,
    PermissionAction.SCAN_CREATE_OWN,
    PermissionAction.CONSULTATION_PARTICIPATE,
  ],
  [UserRole.doctor]: [
    PermissionAction.USER_READ_SELF,
    PermissionAction.USER_UPDATE_SELF,
    PermissionAction.USER_DELETE_SELF,
    PermissionAction.DOCTOR_ONBOARD_SELF,
    PermissionAction.DOCTOR_CLINICAL_PRACTICE,
    PermissionAction.CONSULTATION_PARTICIPATE,
  ],
  [UserRole.admin]: [
    PermissionAction.USER_READ_SELF,
    PermissionAction.USER_UPDATE_SELF,
    PermissionAction.USER_DELETE_SELF,
    PermissionAction.ADMIN_MANAGE_PLATFORM,
  ],
};

/**
 * Centralized resource-ownership and anti-IDOR/BOLA policy enforcement service.
 */
@Injectable()
export class AuthorizationPolicyService {
  hasPermission(role: UserRole, action: PermissionAction): boolean {
    return ROLE_PERMISSIONS_MATRIX[role]?.includes(action) ?? false;
  }

  assertPermission(actor: AuthenticatedUser, action: PermissionAction): void {
    if (!this.hasPermission(actor.role, action)) {
      throw new ForbiddenException(`Role '${actor.role}' is not permitted to perform '${action}'`);
    }
  }

  /**
   * Prevents horizontal privilege escalation (IDOR / BOLA) on user-scoped resources.
   */
  assertSelf(actor: AuthenticatedUser, targetUserId: string, resourceName = 'account'): void {
    if (actor.id !== targetUserId) {
      throw new ForbiddenException(`You do not have permission to access this ${resourceName}`);
    }
  }

  /**
   * Allows resource owner OR administrator; rejects all other actors (403 Forbidden).
   */
  assertSelfOrAdmin(
    actor: AuthenticatedUser,
    targetUserId: string,
    resourceName = 'account',
  ): void {
    if (actor.role !== UserRole.admin && actor.id !== targetUserId) {
      throw new ForbiddenException(`You do not have permission to access this ${resourceName}`);
    }
  }

  /**
   * Enforces shared participation (e.g., Patient & assigned Doctor in a consultation or chat).
   */
  assertParticipant(
    actor: AuthenticatedUser,
    participantIds: readonly string[],
    resourceName = 'resource',
  ): void {
    if (actor.role !== UserRole.admin && !participantIds.includes(actor.id)) {
      throw new ForbiddenException(`You are not a participant of this ${resourceName}`);
    }
  }
}
