import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AdminInvitationStatus,
  DoctorVerificationStatus,
  Prisma,
  UserRole,
  UserStatus,
} from '@prisma/client';
import type { EnvConfig } from '../../common/config/env.validation';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { MailService } from '../../common/mail/mail.module';
import { PrismaService } from '../../common/prisma/prisma.service';
import { PasswordService } from '../auth/password.service';
import { AdminPermissionsService } from './admin-permissions';
import type {
  AcceptAdminInvitationDto,
  CreateAdminInvitationDto,
  ListInvitationsQueryDto,
} from './dto/admin.dto';

@Injectable()
export class AdminInvitationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService<EnvConfig, true>,
    private readonly permissionsService: AdminPermissionsService,
    private readonly passwordService: PasswordService,
    private readonly mailService: MailService,
  ) {}

  private hashToken(rawToken: string): string {
    return createHash('sha256').update(rawToken).digest('hex');
  }

  async createInvitation(
    actor: AuthenticatedUser,
    dto: CreateAdminInvitationDto,
    ipAddress?: string | null,
  ) {
    const targetUserRole = dto.targetUserRole ?? UserRole.admin;
    if (targetUserRole !== UserRole.admin && targetUserRole !== UserRole.doctor) {
      throw new BadRequestException('Invitations may only target admin or doctor accounts');
    }

    const email = dto.email.trim().toLowerCase();
    const actorAccess = await this.permissionsService.resolveAccess(actor.id);

    let adminRole: { id: string; code: string; name: string; permissions: string[] } | null = null;
    if (targetUserRole === UserRole.admin) {
      if (!dto.adminRoleCode) {
        throw new BadRequestException('adminRoleCode is required when inviting an administrator');
      }
      adminRole = await this.prisma.adminRole.findUnique({
        where: { code: dto.adminRoleCode },
        select: { id: true, code: true, name: true, permissions: true },
      });
      if (!adminRole) {
        throw new NotFoundException(`Admin role '${dto.adminRoleCode}' not found`);
      }
      this.permissionsService.assertWithinDelegationScope(actorAccess, adminRole.permissions);
    }

    const existingUser = await this.prisma.user.findFirst({
      where: { email: { equals: email, mode: 'insensitive' }, deletedAt: null },
      select: { id: true },
    });
    if (existingUser) {
      throw new ConflictException('An active account with this email already exists');
    }

    const rawToken = randomBytes(32).toString('hex');
    const tokenHash = this.hashToken(rawToken);
    const expiryHours = this.configService.get('ADMIN_INVITATION_EXPIRY_HOURS', { infer: true });
    const expiresAt = new Date(Date.now() + expiryHours * 60 * 60 * 1000);

    const invitation = await this.prisma.executeInTransaction(async (tx) => {
      // Expire any stale pending invitation for the same email
      await tx.adminInvitation.updateMany({
        where: {
          email: { equals: email, mode: 'insensitive' },
          status: AdminInvitationStatus.pending,
          expiresAt: { lte: new Date() },
        },
        data: { status: AdminInvitationStatus.expired },
      });

      const activePending = await tx.adminInvitation.findFirst({
        where: {
          email: { equals: email, mode: 'insensitive' },
          status: AdminInvitationStatus.pending,
        },
        select: { id: true },
      });
      if (activePending) {
        throw new ConflictException('A pending invitation already exists for this email');
      }

      const created = await tx.adminInvitation.create({
        data: {
          email,
          targetUserRole,
          adminRoleId: adminRole?.id ?? null,
          tokenHash,
          status: AdminInvitationStatus.pending,
          invitedBy: actor.id,
          expiresAt,
        },
        select: {
          id: true,
          email: true,
          targetUserRole: true,
          status: true,
          expiresAt: true,
          createdAt: true,
          adminRole: { select: { code: true, name: true } },
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          actorRole: actor.role,
          action: 'admin.invitation_created',
          targetType: 'admin_invitation',
          targetId: created.id,
          ipAddress: ipAddress?.slice(0, 45) ?? null,
          metadata: {
            targetUserRole,
            adminRoleCode: adminRole?.code ?? null,
            expiresAt: expiresAt.toISOString(),
          } satisfies Prisma.InputJsonObject,
        },
      });

      return created;
    });

    // Deliver single-use invitation token via email (NEVER sends any password)
    const roleLabel =
      targetUserRole === UserRole.admin
        ? `Naillix Administrator (${adminRole?.name ?? 'Restricted'})`
        : 'Naillix Doctor';
    await this.mailService.sendNotificationEmail({
      toEmail: email,
      subject: `You are invited to join ${roleLabel}`,
      textBody: `You have been invited to create your ${roleLabel} account. Use your single-use invitation token to set your own password before ${expiresAt.toISOString()}. Token: ${rawToken}`,
      templateKey: 'admin.invitation',
    });

    return {
      ...invitation,
      // Never return rawToken in API response; delivered strictly via email channel
      deliveryChannel: 'email',
    };
  }

  async listInvitations(query: ListInvitationsQueryDto) {
    const limit = Math.min(query.limit ?? 20, 100);
    // Mark expired pending invitations cleanly
    await this.prisma.adminInvitation.updateMany({
      where: {
        status: AdminInvitationStatus.pending,
        expiresAt: { lte: new Date() },
      },
      data: { status: AdminInvitationStatus.expired },
    });

    const items = await this.prisma.adminInvitation.findMany({
      where: query.status ? { status: query.status } : undefined,
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: {
        id: true,
        email: true,
        targetUserRole: true,
        status: true,
        invitedBy: true,
        acceptedBy: true,
        expiresAt: true,
        acceptedAt: true,
        revokedAt: true,
        createdAt: true,
        adminRole: { select: { code: true, name: true } },
      },
    });
    return { items };
  }

  async revokeInvitation(
    actor: AuthenticatedUser,
    invitationId: string,
    ipAddress?: string | null,
  ) {
    return this.prisma.executeInTransaction(async (tx) => {
      const inv = await tx.adminInvitation.findUnique({
        where: { id: invitationId },
        select: { id: true, status: true, targetUserRole: true },
      });
      if (!inv) {
        throw new NotFoundException('Invitation not found');
      }
      if (inv.status !== AdminInvitationStatus.pending) {
        throw new ConflictException(`Invitation cannot be revoked in status '${inv.status}'`);
      }

      const updated = await tx.adminInvitation.update({
        where: { id: invitationId },
        data: {
          status: AdminInvitationStatus.revoked,
          revokedAt: new Date(),
          revokedBy: actor.id,
        },
        select: {
          id: true,
          email: true,
          status: true,
          revokedAt: true,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          actorRole: actor.role,
          action: 'admin.invitation_revoked',
          targetType: 'admin_invitation',
          targetId: invitationId,
          ipAddress: ipAddress?.slice(0, 45) ?? null,
          metadata: {
            targetUserRole: inv.targetUserRole,
          } satisfies Prisma.InputJsonObject,
        },
      });

      return updated;
    });
  }

  /**
   * Public single-use invitation acceptance with serializable transaction protection
   * against concurrent replay. Never grants unrestricted super_admin unless explicitly assigned.
   */
  async acceptInvitation(dto: AcceptAdminInvitationDto, ipAddress?: string | null) {
    const tokenHash = this.hashToken(dto.token.trim());
    const passwordHash = await this.passwordService.hashPassword(dto.password);

    return this.prisma.executeInTransaction(
      async (tx) => {
        const inv = await tx.adminInvitation.findUnique({
          where: { tokenHash },
          select: {
            id: true,
            email: true,
            targetUserRole: true,
            adminRoleId: true,
            status: true,
            invitedBy: true,
            expiresAt: true,
            adminRole: { select: { code: true, name: true } },
          },
        });

        if (!inv) {
          throw new NotFoundException('Invalid invitation token');
        }
        if (inv.status === AdminInvitationStatus.accepted) {
          throw new ConflictException('Invitation has already been accepted');
        }
        if (inv.status === AdminInvitationStatus.revoked) {
          throw new ConflictException('Invitation has been revoked');
        }
        if (inv.status === AdminInvitationStatus.expired || inv.expiresAt <= new Date()) {
          if (inv.status === AdminInvitationStatus.pending) {
            await tx.adminInvitation.update({
              where: { id: inv.id },
              data: { status: AdminInvitationStatus.expired },
            });
          }
          throw new ConflictException('Invitation has expired');
        }

        const existing = await tx.user.findFirst({
          where: { email: { equals: inv.email, mode: 'insensitive' }, deletedAt: null },
          select: { id: true },
        });
        if (existing) {
          throw new ConflictException('An account with this email already exists');
        }

        // Atomic single-use claim on pending status
        const claimed = await tx.adminInvitation.updateMany({
          where: { id: inv.id, status: AdminInvitationStatus.pending },
          data: { status: AdminInvitationStatus.accepted, acceptedAt: new Date() },
        });
        if (claimed.count !== 1) {
          throw new ConflictException('Invitation has already been consumed');
        }

        const now = new Date();
        const user = await tx.user.create({
          data: {
            email: inv.email.toLowerCase(),
            passwordHash,
            fullName: dto.fullName.trim(),
            role: inv.targetUserRole,
            status: UserStatus.active,
            emailVerifiedAt: now,
          },
          select: {
            id: true,
            email: true,
            fullName: true,
            role: true,
            status: true,
            createdAt: true,
          },
        });

        await tx.passwordHistory.create({
          data: { userId: user.id, passwordHash },
        });

        await tx.notificationPreference.create({
          data: { userId: user.id },
        });

        if (inv.targetUserRole === UserRole.admin) {
          if (!inv.adminRoleId) {
            throw new BadRequestException('Admin invitation is missing an assigned role');
          }
          await tx.adminRoleAssignment.create({
            data: {
              userId: user.id,
              roleId: inv.adminRoleId,
              assignedBy: inv.invitedBy,
            },
          });
        } else if (inv.targetUserRole === UserRole.doctor) {
          // Invited doctors still undergo standard verification; never auto-verified
          await tx.doctorProfile.create({
            data: {
              userId: user.id,
              specialty: 'Pending Onboarding',
              verificationStatus: DoctorVerificationStatus.pending,
            },
          });
        }

        await tx.adminInvitation.update({
          where: { id: inv.id },
          data: { acceptedBy: user.id },
        });

        await tx.auditLog.create({
          data: {
            actorId: user.id,
            actorRole: user.role,
            action: 'admin.invitation_accepted',
            targetType: 'admin_invitation',
            targetId: inv.id,
            ipAddress: ipAddress?.slice(0, 45) ?? null,
            metadata: {
              targetUserRole: inv.targetUserRole,
              adminRoleCode: inv.adminRole?.code ?? null,
            } satisfies Prisma.InputJsonObject,
          },
        });

        return {
          user,
          assignedAdminRole: inv.adminRole?.code ?? null,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }
}
