import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ConsultationStatus,
  PaymentStatus,
  Prisma,
  SettlementStatus,
  SubscriptionStatus,
  UserRole,
  UserStatus,
} from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import { AdminPermissionsService } from './admin-permissions';
import type { AdminListPatientsQueryDto } from './dto/admin.dto';

@Injectable()
export class AdminUsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly permissionsService: AdminPermissionsService,
  ) {}

  /**
   * Lists patients with strictly non-clinical, non-credential administrative fields.
   * Medical images, AI reports, clinical notes, and private chat messages are excluded.
   */
  async listPatients(query: AdminListPatientsQueryDto) {
    const page = query.page ?? 1;
    const limit = Math.min(query.limit ?? 20, 100);
    const skip = (page - 1) * limit;

    const where: Prisma.UserWhereInput = {
      role: UserRole.patient,
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.search?.trim()
        ? {
            OR: [
              { fullName: { contains: query.search.trim(), mode: 'insensitive' } },
              { email: { contains: query.search.trim(), mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [total, users] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        select: {
          id: true,
          fullName: true,
          email: true,
          status: true,
          locale: true,
          emailVerifiedAt: true,
          lastLoginAt: true,
          createdAt: true,
          subscriptions: {
            where: {
              status: { in: [SubscriptionStatus.active, SubscriptionStatus.canceled] },
              currentPeriodEnd: { gt: new Date() },
            },
            orderBy: { currentPeriodEnd: 'desc' },
            take: 1,
            select: {
              planCode: true,
              status: true,
              currentPeriodEnd: true,
            },
          },
          _count: {
            select: {
              nailScans: true,
              patientConsultations: true,
            },
          },
        },
      }),
    ]);

    return {
      items: users.map((u) => ({
        id: u.id,
        fullName: u.fullName,
        email: u.email,
        status: u.status,
        locale: u.locale,
        emailVerified: Boolean(u.emailVerifiedAt),
        lastLoginAt: u.lastLoginAt,
        createdAt: u.createdAt,
        activeSubscription: u.subscriptions[0] ?? null,
        scansCount: u._count.nailScans,
        consultationsCount: u._count.patientConsultations,
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Administrative patient detail summary — explicitly excludes PHI/clinical fields
   * (no medical history, no scan images, no AI diagnosis/reports, no clinical notes, no chat bodies).
   */
  async getPatientDetail(patientId: string) {
    const user = await this.prisma.user.findFirst({
      where: { id: patientId, role: UserRole.patient, deletedAt: null },
      select: {
        id: true,
        fullName: true,
        email: true,
        status: true,
        locale: true,
        timezone: true,
        emailVerifiedAt: true,
        lastLoginAt: true,
        createdAt: true,
        updatedAt: true,
        subscriptions: {
          orderBy: { createdAt: 'desc' },
          take: 5,
          select: {
            id: true,
            planCode: true,
            status: true,
            currentPeriodStart: true,
            currentPeriodEnd: true,
            canceledAt: true,
          },
        },
        _count: {
          select: {
            nailScans: true,
            patientConsultations: true,
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException('Patient not found');
    }

    const [verifiedSpend, statusHistory] = await Promise.all([
      this.prisma.payment.aggregate({
        where: {
          userId: patientId,
          status: { in: [PaymentStatus.successful, PaymentStatus.refunded] },
          verifiedAt: { not: null },
        },
        _count: { _all: true },
        _sum: { amountEgp: true, refundedAmountEgp: true },
      }),
      this.prisma.accountStatusHistory.findMany({
        where: { userId: patientId },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: {
          id: true,
          previousStatus: true,
          newStatus: true,
          reason: true,
          actorId: true,
          createdAt: true,
        },
      }),
    ]);

    return {
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      status: user.status,
      locale: user.locale,
      timezone: user.timezone,
      emailVerified: Boolean(user.emailVerifiedAt),
      lastLoginAt: user.lastLoginAt,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      activitySummary: {
        scansCount: user._count.nailScans,
        consultationsCount: user._count.patientConsultations,
        verifiedPaymentsCount: verifiedSpend._count._all,
        verifiedSpendEgp: Number(verifiedSpend._sum.amountEgp ?? 0).toFixed(2),
        refundedEgp: Number(verifiedSpend._sum.refundedAmountEgp ?? 0).toFixed(2),
      },
      subscriptions: user.subscriptions,
      statusHistory,
    };
  }

  /**
   * Suspends an account atomically:
   * - Revokes all active refresh_tokens + sets Redis user_before revocation cutoff
   * - Deactivates all FCM device_registrations
   * - Records immutable account_status_history + audit_logs
   * - NEVER deletes medical records, cancels paid appointments, or confiscates doctor earnings;
   *   instead returns counts of open consultations/settlements routed for administrative review.
   */
  async suspendAccount(
    actor: AuthenticatedUser,
    targetUserId: string,
    reason: string,
    ipAddress?: string | null,
  ) {
    if (actor.id === targetUserId) {
      throw new ForbiddenException('Administrators cannot suspend their own account');
    }

    const actorAccess = await this.permissionsService.resolveAccess(actor.id);

    const result = await this.prisma.executeInTransaction(
      async (tx) => {
        const target = await tx.user.findFirst({
          where: { id: targetUserId, deletedAt: null },
          select: { id: true, role: true, status: true },
        });
        if (!target) {
          throw new NotFoundException('Account not found');
        }
        if (target.status === UserStatus.suspended) {
          throw new ConflictException('Account is already suspended');
        }

        // Only super_admin may suspend another administrator, and never the final active super_admin
        if (target.role === UserRole.admin) {
          if (!actorAccess.isSuperAdmin) {
            throw new ForbiddenException('Only a super_admin can suspend administrator accounts');
          }
          const superAdminRole = await tx.adminRole.findUnique({
            where: { code: 'super_admin' },
            select: { id: true },
          });
          if (superAdminRole) {
            const targetIsSuper = await tx.adminRoleAssignment.findFirst({
              where: { userId: target.id, roleId: superAdminRole.id, revokedAt: null },
              select: { id: true },
            });
            if (targetIsSuper) {
              const otherSuperAdmins = await tx.adminRoleAssignment.count({
                where: {
                  roleId: superAdminRole.id,
                  revokedAt: null,
                  userId: { not: target.id },
                  user: { status: UserStatus.active, deletedAt: null },
                },
              });
              if (otherSuperAdmins === 0) {
                throw new ConflictException('Cannot suspend the final active super_admin account');
              }
            }
          }
        }

        const now = new Date();
        await tx.user.update({
          where: { id: target.id },
          data: { status: UserStatus.suspended },
        });

        await tx.refreshToken.updateMany({
          where: { userId: target.id, revokedAt: null },
          data: { revokedAt: now },
        });

        await tx.deviceRegistration.updateMany({
          where: { userId: target.id, isActive: true },
          data: { isActive: false, invalidatedReason: 'account_suspended' },
        });

        const history = await tx.accountStatusHistory.create({
          data: {
            userId: target.id,
            previousStatus: target.status,
            newStatus: UserStatus.suspended,
            reason,
            actorId: actor.id,
          },
          select: {
            id: true,
            previousStatus: true,
            newStatus: true,
            reason: true,
            createdAt: true,
          },
        });

        const [openConsultations, pendingSettlements] = await Promise.all([
          tx.consultation.count({
            where: {
              OR: [{ patientId: target.id }, { doctorId: target.id }],
              status: { in: [ConsultationStatus.pending, ConsultationStatus.scheduled] },
            },
          }),
          target.role === UserRole.doctor
            ? tx.settlement.count({
                where: {
                  doctorId: target.id,
                  status: { in: [SettlementStatus.pending, SettlementStatus.processing] },
                },
              })
            : Promise.resolve(0),
        ]);

        await tx.auditLog.create({
          data: {
            actorId: actor.id,
            actorRole: actor.role,
            action: 'admin.account_suspended',
            targetType: 'user',
            targetId: target.id,
            ipAddress: ipAddress?.slice(0, 45) ?? null,
            metadata: {
              previousStatus: target.status,
              newStatus: UserStatus.suspended,
              reason,
              openConsultationsRequiringReview: openConsultations,
              pendingSettlementsRequiringReview: pendingSettlements,
            } satisfies Prisma.InputJsonObject,
          },
        });

        return {
          userId: target.id,
          role: target.role,
          status: UserStatus.suspended,
          history,
          reviewFlags: {
            openConsultationsRequiringReview: openConsultations,
            pendingSettlementsRequiringReview: pendingSettlements,
          },
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    // Revoke active JWTs immediately in Redis
    await this.redis
      .setWithTtl(
        `revoked:user_before:${targetUserId}`,
        Math.floor(Date.now() / 1000).toString(),
        86400,
      )
      .catch(() => undefined);

    return result;
  }

  async reactivateAccount(
    actor: AuthenticatedUser,
    targetUserId: string,
    reason: string,
    ipAddress?: string | null,
  ) {
    const actorAccess = await this.permissionsService.resolveAccess(actor.id);

    return this.prisma.executeInTransaction(async (tx) => {
      const target = await tx.user.findFirst({
        where: { id: targetUserId, deletedAt: null },
        select: { id: true, role: true, status: true },
      });
      if (!target) {
        throw new NotFoundException('Account not found');
      }
      if (target.status !== UserStatus.suspended) {
        throw new BadRequestException('Only suspended accounts can be reactivated');
      }
      if (target.role === UserRole.admin && !actorAccess.isSuperAdmin) {
        throw new ForbiddenException('Only a super_admin can reactivate administrator accounts');
      }

      await tx.user.update({
        where: { id: target.id },
        data: { status: UserStatus.active },
      });

      const history = await tx.accountStatusHistory.create({
        data: {
          userId: target.id,
          previousStatus: target.status,
          newStatus: UserStatus.active,
          reason,
          actorId: actor.id,
        },
        select: {
          id: true,
          previousStatus: true,
          newStatus: true,
          reason: true,
          createdAt: true,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          actorRole: actor.role,
          action: 'admin.account_reactivated',
          targetType: 'user',
          targetId: target.id,
          ipAddress: ipAddress?.slice(0, 45) ?? null,
          metadata: {
            previousStatus: target.status,
            newStatus: UserStatus.active,
            reason,
          } satisfies Prisma.InputJsonObject,
        },
      });

      return {
        userId: target.id,
        role: target.role,
        status: UserStatus.active,
        history,
      };
    });
  }

  async getAccountStatusHistory(targetUserId: string) {
    const exists = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, status: true, role: true },
    });
    if (!exists) {
      throw new NotFoundException('Account not found');
    }

    const items = await this.prisma.accountStatusHistory.findMany({
      where: { userId: targetUserId },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        previousStatus: true,
        newStatus: true,
        reason: true,
        actorId: true,
        createdAt: true,
      },
    });

    return {
      userId: exists.id,
      role: exists.role,
      currentStatus: exists.status,
      items,
    };
  }
}
