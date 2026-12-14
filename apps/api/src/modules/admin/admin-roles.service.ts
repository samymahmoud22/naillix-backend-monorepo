import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UserRole, UserStatus } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ALL_ADMIN_PERMISSIONS, AdminPermissionsService } from './admin-permissions';

@Injectable()
export class AdminRolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissionsService: AdminPermissionsService,
  ) {}

  async listRoles() {
    const roles = await this.prisma.adminRole.findMany({
      orderBy: { code: 'asc' },
      select: {
        id: true,
        code: true,
        name: true,
        description: true,
        permissions: true,
        isSystem: true,
        createdAt: true,
      },
    });
    return {
      roles,
      availablePermissions: ALL_ADMIN_PERMISSIONS,
    };
  }

  async getMyAccess(actor: AuthenticatedUser) {
    const access = await this.permissionsService.resolveAccess(actor.id);
    return {
      userId: actor.id,
      roles: access.roles,
      permissions: Array.from(access.permissions).sort(),
      isBootstrapAdmin: access.isBootstrapAdmin,
      isSuperAdmin: access.isSuperAdmin,
    };
  }

  async assignRole(
    actor: AuthenticatedUser,
    targetUserId: string,
    roleCode: string,
    ipAddress?: string | null,
  ) {
    if (actor.id === targetUserId) {
      throw new ForbiddenException('Administrators cannot assign roles to themselves');
    }

    const actorAccess = await this.permissionsService.resolveAccess(actor.id);

    const [targetUser, role] = await Promise.all([
      this.prisma.user.findFirst({
        where: { id: targetUserId, deletedAt: null },
        select: { id: true, email: true, role: true, status: true },
      }),
      this.prisma.adminRole.findUnique({
        where: { code: roleCode },
        select: { id: true, code: true, name: true, permissions: true },
      }),
    ]);

    if (!targetUser) {
      throw new NotFoundException('Target user not found');
    }
    if (targetUser.role !== UserRole.admin) {
      throw new BadRequestException(
        'Administrative roles can only be assigned to administrator accounts',
      );
    }
    if (targetUser.status !== UserStatus.active) {
      throw new ConflictException('Cannot assign administrative roles to a non-active account');
    }
    if (!role) {
      throw new NotFoundException(`Admin role '${roleCode}' not found`);
    }

    this.permissionsService.assertWithinDelegationScope(actorAccess, role.permissions);

    return this.prisma.executeInTransaction(async (tx) => {
      const existing = await tx.adminRoleAssignment.findFirst({
        where: { userId: targetUserId, roleId: role.id, revokedAt: null },
        select: { id: true },
      });
      if (existing) {
        throw new ConflictException(`User already holds active role '${role.code}'`);
      }

      const assignment = await tx.adminRoleAssignment.create({
        data: {
          userId: targetUserId,
          roleId: role.id,
          assignedBy: actor.id,
        },
        select: {
          id: true,
          userId: true,
          assignedAt: true,
          role: { select: { code: true, name: true, permissions: true } },
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          actorRole: actor.role,
          action: 'admin.role_assigned',
          targetType: 'user',
          targetId: targetUserId,
          ipAddress: ipAddress?.slice(0, 45) ?? null,
          metadata: {
            roleCode: role.code,
            assignmentId: assignment.id,
          } satisfies Prisma.InputJsonObject,
        },
      });

      return assignment;
    });
  }

  async revokeRole(
    actor: AuthenticatedUser,
    targetUserId: string,
    roleCode: string,
    ipAddress?: string | null,
  ) {
    const actorAccess = await this.permissionsService.resolveAccess(actor.id);

    const role = await this.prisma.adminRole.findUnique({
      where: { code: roleCode },
      select: { id: true, code: true, permissions: true },
    });
    if (!role) {
      throw new NotFoundException(`Admin role '${roleCode}' not found`);
    }

    this.permissionsService.assertWithinDelegationScope(actorAccess, role.permissions);

    return this.prisma.executeInTransaction(
      async (tx) => {
        const activeAssignment = await tx.adminRoleAssignment.findFirst({
          where: { userId: targetUserId, roleId: role.id, revokedAt: null },
          select: { id: true },
        });
        if (!activeAssignment) {
          throw new NotFoundException(
            `Active assignment for role '${role.code}' not found for user`,
          );
        }

        // Concurrency-safe final super_admin protection
        if (role.code === 'super_admin') {
          const remainingSuperAdmins = await tx.adminRoleAssignment.count({
            where: {
              roleId: role.id,
              revokedAt: null,
              userId: { not: targetUserId },
              user: { status: UserStatus.active, deletedAt: null },
            },
          });
          if (remainingSuperAdmins === 0) {
            throw new ConflictException(
              'Cannot revoke the final active super_admin assignment; assign another super_admin first',
            );
          }
        }

        const updated = await tx.adminRoleAssignment.update({
          where: { id: activeAssignment.id },
          data: {
            revokedAt: new Date(),
            revokedBy: actor.id,
          },
          select: {
            id: true,
            userId: true,
            revokedAt: true,
            role: { select: { code: true, name: true } },
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: actor.id,
            actorRole: actor.role,
            action: 'admin.role_revoked',
            targetType: 'user',
            targetId: targetUserId,
            ipAddress: ipAddress?.slice(0, 45) ?? null,
            metadata: {
              roleCode: role.code,
              assignmentId: activeAssignment.id,
            } satisfies Prisma.InputJsonObject,
          },
        });

        return updated;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }

  async getAccessHistory(userId?: string, limit = 50) {
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const items = await this.prisma.adminRoleAssignment.findMany({
      where: userId ? { userId } : undefined,
      orderBy: { assignedAt: 'desc' },
      take: safeLimit,
      select: {
        id: true,
        userId: true,
        assignedBy: true,
        assignedAt: true,
        revokedAt: true,
        revokedBy: true,
        role: { select: { code: true, name: true } },
        user: { select: { fullName: true, email: true, status: true } },
      },
    });
    return { items };
  }
}
