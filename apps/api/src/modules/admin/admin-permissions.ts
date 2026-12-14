import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../common/prisma/prisma.service';

export enum AdminPermission {
  DASHBOARD_READ = 'dashboard:read',
  DASHBOARD_FINANCIAL = 'dashboard:financial',
  PATIENTS_READ = 'patients:read',
  DOCTORS_READ = 'doctors:read',
  ACCOUNTS_SUSPEND = 'accounts:suspend',
  VERIFICATION_READ = 'verification:read',
  VERIFICATION_DOCUMENTS_READ = 'verification:documents:read',
  VERIFICATION_DECIDE = 'verification:decide',
  INVITATIONS_MANAGE = 'invitations:manage',
  ROLES_MANAGE = 'roles:manage',
  APPOINTMENTS_READ = 'appointments:read',
  CONSULTATIONS_READ = 'consultations:read',
  SCANS_OPS_READ = 'scans:ops_read',
  PAYMENTS_READ = 'payments:read',
  PAYMENTS_REFUND = 'payments:refund',
  PAYMENTS_RECONCILE = 'payments:reconcile',
  PLANS_MANAGE = 'plans:manage',
  SUBSCRIPTIONS_READ = 'subscriptions:read',
  SETTLEMENTS_READ = 'settlements:read',
  SETTLEMENTS_APPROVE = 'settlements:approve',
  SETTLEMENTS_EXECUTE = 'settlements:execute',
  AUDIT_READ = 'audit:read',
  EXPORTS_OPERATIONAL = 'exports:operational',
  EXPORTS_FINANCIAL = 'exports:financial',
  SYSTEM_HEALTH_READ = 'system:health_read',
  JOBS_READ = 'jobs:read',
}

export const ALL_ADMIN_PERMISSIONS: readonly AdminPermission[] = Object.values(AdminPermission);

export const ADMIN_PERMISSIONS_KEY = 'naillix:admin_permissions';

/**
 * Declares granular administrative permissions required on an admin endpoint.
 * Enforced live against PostgreSQL on every request (no waiting for JWT expiry on revocation).
 */
export const RequireAdminPermissions = (...permissions: AdminPermission[]) =>
  SetMetadata(ADMIN_PERMISSIONS_KEY, permissions);

export interface ResolvedAdminAccess {
  roles: string[];
  permissions: Set<string>;
  isBootstrapAdmin: boolean;
  isSuperAdmin: boolean;
}

@Injectable()
export class AdminPermissionsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Resolves effective administrative permissions live from PostgreSQL:
   * - Active `admin_role_assignments` -> exact union of active role permissions (strict least privilege).
   * - Revoked `admin_role_assignments` with 0 active -> ZERO permissions (immediate revocation).
   * - Legacy/bootstrap `users.role = 'admin'` with zero assignment rows ever -> platform bootstrap permissions
   *   (financial settlement UUID grants remain independently enforced by `FinancePermissions`).
   */
  async resolveAccess(userId: string): Promise<ResolvedAdminAccess> {
    const assignments = await this.prisma.adminRoleAssignment.findMany({
      where: { userId },
      select: {
        revokedAt: true,
        role: {
          select: {
            code: true,
            permissions: true,
          },
        },
      },
    });

    if (assignments.length === 0) {
      return {
        roles: ['bootstrap_admin'],
        permissions: new Set<string>(ALL_ADMIN_PERMISSIONS),
        isBootstrapAdmin: true,
        isSuperAdmin: true,
      };
    }

    const active = assignments.filter((a) => a.revokedAt === null);
    if (active.length === 0) {
      return {
        roles: [],
        permissions: new Set<string>(),
        isBootstrapAdmin: false,
        isSuperAdmin: false,
      };
    }

    const roles: string[] = [];
    const permissions = new Set<string>();
    for (const a of active) {
      roles.push(a.role.code);
      for (const perm of a.role.permissions) {
        permissions.add(perm);
      }
    }

    return {
      roles,
      permissions,
      isBootstrapAdmin: false,
      isSuperAdmin: roles.includes('super_admin'),
    };
  }

  async assertPermissions(
    actor: AuthenticatedUser,
    required: readonly AdminPermission[],
  ): Promise<ResolvedAdminAccess> {
    if (actor.role !== UserRole.admin) {
      throw new ForbiddenException('Administrator role required');
    }
    const access = await this.resolveAccess(actor.id);
    for (const perm of required) {
      if (!access.permissions.has(perm)) {
        throw new ForbiddenException(`Missing required administrative permission: ${perm}`);
      }
    }
    return access;
  }

  /**
   * Enforces that an administrator cannot delegate permissions outside their own scope.
   */
  assertWithinDelegationScope(
    actorAccess: ResolvedAdminAccess,
    targetPermissions: readonly string[],
  ): void {
    if (actorAccess.isSuperAdmin) return;
    for (const perm of targetPermissions) {
      if (!actorAccess.permissions.has(perm)) {
        throw new ForbiddenException(
          `Cannot delegate permission outside your authorized scope: ${perm}`,
        );
      }
    }
  }
}

@Injectable()
export class AdminPermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly permissionsService: AdminPermissionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const required = this.reflector.getAllAndOverride<AdminPermission[] | undefined>(
      ADMIN_PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!required || required.length === 0) {
      return true;
    }

    const req = context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>();
    const user = req.user;
    if (!user || user.role !== UserRole.admin) {
      throw new ForbiddenException('Administrator role required');
    }

    await this.permissionsService.assertPermissions(user, required);
    return true;
  }
}
