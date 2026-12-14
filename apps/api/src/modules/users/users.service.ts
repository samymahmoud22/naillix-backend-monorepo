import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ConsultationStatus,
  DoctorVerificationStatus,
  OAuthProvider,
  UserRole,
  UserStatus,
} from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import {
  AuthorizationPolicyService,
  PermissionAction,
} from '../../common/policies/authorization-policy.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import {
  AVATAR_OBJECT_STORAGE_PORT,
  IAvatarObjectStoragePort,
} from '../../common/storage/avatar-storage.port';
import { PasswordService } from '../auth/password.service';
import {
  APPLE_OAUTH_VERIFIER,
  GOOGLE_OAUTH_VERIFIER,
  IOAuthProviderVerifier,
} from '../auth/providers/oauth-verifier.interface';
import { SessionClientMeta, TokenSessionService } from '../auth/token-session.service';
import type {
  DeleteAccountDto,
  DeleteAccountResponseDto,
  NotificationPreferencesResponseDto,
  UpdateAvatarMetadataDto,
  UpdateNotificationPreferencesDto,
  UpdateUserPersonalInfoDto,
  UpdateUserPreferencesDto,
  UserAccountResponseDto,
  UserPreferencesResponseDto,
} from './dto/users.dto';

const SAFE_USER_SELECT = {
  id: true,
  email: true,
  fullName: true,
  phone: true,
  avatarUrl: true,
  role: true,
  status: true,
  emailVerifiedAt: true,
  locale: true,
  timezone: true,
  updatedAt: true,
  doctorProfile: {
    select: { verificationStatus: true },
  },
} as const;

@Injectable()
export class UsersService {
  constructor(
    private readonly prismaService: PrismaService,
    private readonly authorizationPolicy: AuthorizationPolicyService,
    private readonly passwordService: PasswordService,
    private readonly tokenSessionService: TokenSessionService,
    @Inject(AVATAR_OBJECT_STORAGE_PORT)
    private readonly avatarStorage: IAvatarObjectStoragePort,
    @Optional()
    private readonly redisService?: RedisService,
    @Optional()
    @Inject(GOOGLE_OAUTH_VERIFIER)
    private readonly googleVerifier?: IOAuthProviderVerifier,
    @Optional()
    @Inject(APPLE_OAUTH_VERIFIER)
    private readonly appleVerifier?: IOAuthProviderVerifier,
  ) {}

  async updatePersonalInfo(
    currentUser: AuthenticatedUser,
    dto: UpdateUserPersonalInfoDto,
    meta: SessionClientMeta,
  ): Promise<UserAccountResponseDto> {
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.USER_UPDATE_SELF);

    if (
      dto.fullName === undefined &&
      dto.phone === undefined &&
      dto.locale === undefined &&
      dto.timezone === undefined
    ) {
      throw new BadRequestException('At least one updatable field must be provided');
    }

    const updated = await this.prismaService.executeInTransaction(async (tx) => {
      const user = await tx.user.update({
        where: { id: currentUser.id },
        data: {
          ...(dto.fullName !== undefined ? { fullName: dto.fullName } : {}),
          ...(dto.phone !== undefined ? { phone: dto.phone } : {}),
          ...(dto.locale !== undefined ? { locale: dto.locale } : {}),
          ...(dto.timezone !== undefined ? { timezone: dto.timezone } : {}),
        },
        select: SAFE_USER_SELECT,
      });

      await tx.auditLog.create({
        data: {
          actorId: currentUser.id,
          actorRole: currentUser.role,
          action: 'users.personal_info_updated',
          targetType: 'user',
          targetId: currentUser.id,
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
          metadata: {
            updatedFields: Object.keys(dto).filter(
              (key) => dto[key as keyof UpdateUserPersonalInfoDto] !== undefined,
            ),
          },
        },
      });

      return user;
    });

    return this.mapToSafeAccountDto(updated);
  }

  async updateAvatarMetadata(
    currentUser: AuthenticatedUser,
    dto: UpdateAvatarMetadataDto,
    meta: SessionClientMeta,
  ): Promise<UserAccountResponseDto> {
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.USER_UPDATE_SELF);

    const validated = await this.avatarStorage.validateAvatarMetadata(currentUser.id, {
      storageKey: dto.storageKey,
      mimeType: dto.mimeType,
      fileSizeBytes: dto.fileSizeBytes,
    });

    const updated = await this.prismaService.executeInTransaction(async (tx) => {
      const user = await tx.user.update({
        where: { id: currentUser.id },
        data: { avatarUrl: validated.avatarUrl },
        select: SAFE_USER_SELECT,
      });

      await tx.auditLog.create({
        data: {
          actorId: currentUser.id,
          actorRole: currentUser.role,
          action: 'users.avatar_updated',
          targetType: 'user',
          targetId: currentUser.id,
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
          metadata: { mimeType: dto.mimeType, fileSizeBytes: dto.fileSizeBytes },
        },
      });

      return user;
    });

    return this.mapToSafeAccountDto(updated);
  }

  async updatePreferences(
    currentUser: AuthenticatedUser,
    dto: UpdateUserPreferencesDto,
    meta: SessionClientMeta,
  ): Promise<UserPreferencesResponseDto> {
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.USER_UPDATE_SELF);

    if (dto.locale === undefined && dto.timezone === undefined) {
      throw new BadRequestException('Provide locale or timezone to update preferences');
    }

    const updated = await this.prismaService.executeInTransaction(async (tx) => {
      const user = await tx.user.update({
        where: { id: currentUser.id },
        data: {
          ...(dto.locale !== undefined ? { locale: dto.locale } : {}),
          ...(dto.timezone !== undefined ? { timezone: dto.timezone } : {}),
        },
        select: {
          locale: true,
          timezone: true,
          updatedAt: true,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: currentUser.id,
          actorRole: currentUser.role,
          action: 'users.preferences_updated',
          targetType: 'user',
          targetId: currentUser.id,
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
          metadata: {
            ...(dto.locale ? { locale: dto.locale } : {}),
            ...(dto.timezone ? { timezone: dto.timezone } : {}),
          },
        },
      });

      return user;
    });

    return updated;
  }

  async getNotificationPreferences(
    currentUser: AuthenticatedUser,
  ): Promise<NotificationPreferencesResponseDto> {
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.USER_READ_SELF);

    const prefs = await this.prismaService.notificationPreference.upsert({
      where: { userId: currentUser.id },
      update: {},
      create: { userId: currentUser.id },
    });

    return this.mapNotificationPrefs(currentUser.role, prefs);
  }

  async updateNotificationPreferences(
    currentUser: AuthenticatedUser,
    dto: UpdateNotificationPreferencesDto,
    meta: SessionClientMeta,
  ): Promise<NotificationPreferencesResponseDto> {
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.USER_UPDATE_SELF);

    const hasDoctorFields =
      dto.consultationRequests !== undefined ||
      dto.patientMessages !== undefined ||
      dto.settlementUpdates !== undefined;

    if (hasDoctorFields && currentUser.role !== UserRole.doctor) {
      throw new ForbiddenException(
        'Doctor notification settings can only be modified by doctor accounts',
      );
    }

    if (dto.adminAlerts !== undefined && currentUser.role !== UserRole.admin) {
      throw new ForbiddenException(
        'Admin notification settings can only be modified by administrator accounts',
      );
    }

    const updated = await this.prismaService.executeInTransaction(async (tx) => {
      const existing = await tx.notificationPreference.findUnique({
        where: { userId: currentUser.id },
        select: { adminAlerts: true },
      });

      const mergedAdminAlerts =
        dto.adminAlerts !== undefined
          ? {
              ...(typeof existing?.adminAlerts === 'object' && existing.adminAlerts !== null
                ? (existing.adminAlerts as Record<string, unknown>)
                : {}),
              ...dto.adminAlerts,
            }
          : undefined;

      const prefs = await tx.notificationPreference.upsert({
        where: { userId: currentUser.id },
        create: {
          userId: currentUser.id,
          ...(dto.appointmentReminders !== undefined
            ? { appointmentReminders: dto.appointmentReminders }
            : {}),
          ...(dto.doctorReplies !== undefined ? { doctorReplies: dto.doctorReplies } : {}),
          ...(dto.scanResults !== undefined ? { scanResults: dto.scanResults } : {}),
          ...(dto.planReminders !== undefined ? { planReminders: dto.planReminders } : {}),
          ...(dto.consultationRequests !== undefined
            ? { consultationRequests: dto.consultationRequests }
            : {}),
          ...(dto.patientMessages !== undefined ? { patientMessages: dto.patientMessages } : {}),
          ...(dto.settlementUpdates !== undefined
            ? { settlementUpdates: dto.settlementUpdates }
            : {}),
          ...(dto.emailEnabled !== undefined ? { emailEnabled: dto.emailEnabled } : {}),
          ...(dto.pushEnabled !== undefined ? { pushEnabled: dto.pushEnabled } : {}),
          ...(dto.inAppEnabled !== undefined ? { inAppEnabled: dto.inAppEnabled } : {}),
          ...(mergedAdminAlerts !== undefined ? { adminAlerts: mergedAdminAlerts } : {}),
        },
        update: {
          ...(dto.appointmentReminders !== undefined
            ? { appointmentReminders: dto.appointmentReminders }
            : {}),
          ...(dto.doctorReplies !== undefined ? { doctorReplies: dto.doctorReplies } : {}),
          ...(dto.scanResults !== undefined ? { scanResults: dto.scanResults } : {}),
          ...(dto.planReminders !== undefined ? { planReminders: dto.planReminders } : {}),
          ...(dto.consultationRequests !== undefined
            ? { consultationRequests: dto.consultationRequests }
            : {}),
          ...(dto.patientMessages !== undefined ? { patientMessages: dto.patientMessages } : {}),
          ...(dto.settlementUpdates !== undefined
            ? { settlementUpdates: dto.settlementUpdates }
            : {}),
          ...(dto.emailEnabled !== undefined ? { emailEnabled: dto.emailEnabled } : {}),
          ...(dto.pushEnabled !== undefined ? { pushEnabled: dto.pushEnabled } : {}),
          ...(dto.inAppEnabled !== undefined ? { inAppEnabled: dto.inAppEnabled } : {}),
          ...(mergedAdminAlerts !== undefined ? { adminAlerts: mergedAdminAlerts } : {}),
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: currentUser.id,
          actorRole: currentUser.role,
          action: 'users.notification_preferences_updated',
          targetType: 'notification_preference',
          targetId: currentUser.id,
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
        },
      });

      return prefs;
    });

    return this.mapNotificationPrefs(currentUser.role, updated);
  }

  /**
   * Permanent account deletion (TASK-04.2 / ADR-005):
   * - Requires `currentPassword` (or `confirmationText="DELETE"` for passwordless OAuth accounts).
   * - Blocks deletion if upcoming/pending consultations exist ([PENDING PEND-06/08]).
   * - Soft-deletes & anonymizes PII while preserving clinical/financial ledger FK integrity.
   */
  async deleteAccount(
    currentUser: AuthenticatedUser,
    dto: DeleteAccountDto,
    meta: SessionClientMeta,
  ): Promise<DeleteAccountResponseDto> {
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.USER_DELETE_SELF);

    const user = await this.prismaService.user.findUnique({
      where: { id: currentUser.id },
      select: {
        id: true,
        role: true,
        status: true,
        passwordHash: true,
        deletedAt: true,
      },
    });

    if (!user || user.status === UserStatus.deleted || user.deletedAt !== null) {
      throw new UnauthorizedException('Account is no longer active');
    }

    if (user.passwordHash) {
      if (!dto.currentPassword) {
        throw new BadRequestException('Current password is required to confirm permanent deletion');
      }
      const passwordValid = await this.passwordService.verifyPassword(
        user.passwordHash,
        dto.currentPassword,
      );
      if (!passwordValid) {
        throw new UnauthorizedException('Current password is incorrect');
      }
    } else {
      // TASK-04.3: Passwordless OAuth accounts require verified recent OAuth reauthentication.
      // Typed "DELETE" text alone is strictly rejected.
      if (!dto.reauthProvider || !dto.reauthIdToken) {
        throw new BadRequestException(
          'Verified recent OAuth reauthentication (reauthProvider and reauthIdToken) is required for passwordless account deletion',
        );
      }

      const verifier =
        dto.reauthProvider === OAuthProvider.google ? this.googleVerifier : this.appleVerifier;
      if (!verifier || !verifier.isConfigured()) {
        throw new UnauthorizedException(
          `OAuth reauthentication provider '${dto.reauthProvider}' is not configured`,
        );
      }

      // Replay protection on the OAuth reauth token
      const tokenDigest = createHash('sha256').update(dto.reauthIdToken).digest('hex');
      if (this.redisService) {
        const fresh = await this.redisService.setNxWithTtl(
          `oauth:reauth:used:${tokenDigest}`,
          user.id,
          600,
        );
        if (!fresh) {
          throw new UnauthorizedException('OAuth reauthentication token has already been used');
        }
      }

      const verifiedIdentity = await verifier.verifyIdToken(dto.reauthIdToken, dto.reauthNonce);
      if (!verifiedIdentity.emailVerified) {
        throw new UnauthorizedException(
          'OAuth reauthentication requires a verified provider email address',
        );
      }

      const linkedAccount = await this.prismaService.oAuthAccount.findUnique({
        where: {
          provider_providerUserId: {
            provider: verifiedIdentity.provider,
            providerUserId: verifiedIdentity.subject,
          },
        },
        select: { userId: true },
      });

      if (!linkedAccount || linkedAccount.userId !== user.id) {
        throw new ForbiddenException('OAuth reauthentication identity does not match this account');
      }
    }

    // Preserve active paid/pending appointments until cancellation/refund automation policy is finalized
    const activeConsultationsCount = await this.prismaService.consultation.count({
      where: {
        OR: [{ patientId: user.id }, { doctorId: user.id }],
        status: { in: [ConsultationStatus.pending, ConsultationStatus.scheduled] },
      },
    });

    if (activeConsultationsCount > 0) {
      throw new ConflictException({
        statusCode: 409,
        error: 'ACTIVE_CONSULTATIONS_EXIST',
        message:
          'You have pending or scheduled consultations. Please complete or cancel them before deleting your account.',
      });
    }

    const deletedAt = new Date();
    const anonymizedEmail = `deleted_${user.id}@anonymized.naillix.local`;

    await this.prismaService.executeInTransaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          email: anonymizedEmail,
          passwordHash: null,
          fullName: 'Deleted User',
          phone: null,
          avatarUrl: null,
          status: UserStatus.deleted,
          deletedAt,
        },
      });

      if (user.role === UserRole.patient) {
        await tx.patientProfile.updateMany({
          where: { userId: user.id },
          data: {
            dateOfBirth: null,
            notesForDoctor: null,
          },
        });
      } else if (user.role === UserRole.doctor) {
        await tx.doctorProfile.updateMany({
          where: { userId: user.id },
          data: {
            dateOfBirth: null,
            bio: null,
            clinicAddress: null,
            payoutBankIbanEnc: null,
            payoutBankLast4: null,
            verificationStatus: DoctorVerificationStatus.suspended,
          },
        });
      }

      // Remove ephemeral authentication secrets & tokenized payment cards
      await Promise.all([
        tx.oAuthAccount.deleteMany({ where: { userId: user.id } }),
        tx.otpCode.deleteMany({ where: { userId: user.id } }),
        tx.passwordHistory.deleteMany({ where: { userId: user.id } }),
        tx.paymentMethodRecord.deleteMany({ where: { userId: user.id } }),
      ]);

      await this.tokenSessionService.revokeAllUserSessions(
        user.id,
        {
          jti: currentUser.jti,
          tokenExpiresAtSec: currentUser.tokenExpiresAtSec,
        },
        tx,
      );

      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorRole: user.role,
          action: 'users.account_deleted',
          targetType: 'user',
          targetId: user.id,
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
          metadata: {
            softDeleted: true,
            piiAnonymized: true,
          },
        },
      });
    });

    return {
      message: 'Your account has been deleted and all active sessions have been signed out.',
      deletedAt: deletedAt.toISOString(),
    };
  }

  private mapToSafeAccountDto(user: {
    id: string;
    email: string;
    fullName: string;
    phone: string | null;
    avatarUrl: string | null;
    role: UserRole;
    status: UserStatus;
    emailVerifiedAt: Date | null;
    locale: UserAccountResponseDto['locale'];
    timezone: string;
    updatedAt: Date;
    doctorProfile: { verificationStatus: DoctorVerificationStatus } | null;
  }): UserAccountResponseDto {
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      phone: user.phone,
      avatarUrl: user.avatarUrl,
      role: user.role,
      status: user.status,
      emailVerified: Boolean(user.emailVerifiedAt),
      locale: user.locale,
      timezone: user.timezone,
      ...(user.doctorProfile
        ? { doctorVerificationStatus: user.doctorProfile.verificationStatus }
        : {}),
      updatedAt: user.updatedAt,
    };
  }

  private mapNotificationPrefs(
    role: UserRole,
    prefs: {
      appointmentReminders: boolean;
      doctorReplies: boolean;
      scanResults: boolean;
      planReminders: boolean;
      consultationRequests: boolean;
      patientMessages: boolean;
      settlementUpdates: boolean;
      emailEnabled: boolean;
      pushEnabled: boolean;
      inAppEnabled: boolean;
      adminAlerts: unknown;
      updatedAt: Date;
    },
  ): NotificationPreferencesResponseDto {
    return {
      securityAndPaymentAlerts: true,
      appointmentReminders: prefs.appointmentReminders,
      doctorReplies: prefs.doctorReplies,
      scanResults: prefs.scanResults,
      planReminders: prefs.planReminders,
      emailEnabled: prefs.emailEnabled,
      pushEnabled: prefs.pushEnabled,
      inAppEnabled: prefs.inAppEnabled,
      ...(role === UserRole.doctor
        ? {
            consultationRequests: prefs.consultationRequests,
            patientMessages: prefs.patientMessages,
            settlementUpdates: prefs.settlementUpdates,
          }
        : {}),
      ...(role === UserRole.admin
        ? {
            adminAlerts:
              typeof prefs.adminAlerts === 'object' && prefs.adminAlerts !== null
                ? (prefs.adminAlerts as Record<string, boolean>)
                : {},
          }
        : {}),
      updatedAt: prefs.updatedAt,
    };
  }
}
