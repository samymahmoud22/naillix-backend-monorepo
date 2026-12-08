import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { ConsultationStatus, Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import {
  AuthorizationPolicyService,
  PermissionAction,
} from '../../common/policies/authorization-policy.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  AVATAR_OBJECT_STORAGE_PORT,
  IAvatarObjectStoragePort,
} from '../../common/storage/avatar-storage.port';
import type { SessionClientMeta } from '../auth/token-session.service';
import type {
  AvatarUploadResponseDto,
  PatientProfileResponseDto,
  UpdatePatientProfileDto,
} from './dto/patients.dto';

@Injectable()
export class PatientsService {
  private readonly logger = new Logger(PatientsService.name);

  constructor(
    private readonly prismaService: PrismaService,
    private readonly authorizationPolicy: AuthorizationPolicyService,
    @Inject(AVATAR_OBJECT_STORAGE_PORT)
    private readonly avatarStorage: IAvatarObjectStoragePort,
  ) {}

  async getMyProfile(currentUser: AuthenticatedUser): Promise<PatientProfileResponseDto> {
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.PATIENT_PROFILE_MANAGE);

    const [user, profile, scansCount, consultationsCount, distinctDoctors] = await Promise.all([
      this.prismaService.user.findUniqueOrThrow({
        where: { id: currentUser.id },
        select: {
          id: true,
          email: true,
          fullName: true,
          phone: true,
          avatarUrl: true,
          locale: true,
          timezone: true,
        },
      }),
      this.prismaService.patientProfile.upsert({
        where: { userId: currentUser.id },
        update: {},
        create: { userId: currentUser.id },
        select: {
          userId: true,
          dateOfBirth: true,
          gender: true,
          allergies: true,
          medicalConditions: true,
          inheritedConditions: true,
          currentMedications: true,
          notesForDoctor: true,
          updatedAt: true,
        },
      }),
      this.prismaService.nailScan.count({
        where: { patientId: currentUser.id, deletedAt: null },
      }),
      this.prismaService.consultation.count({
        where: {
          patientId: currentUser.id,
          status: { notIn: [ConsultationStatus.pending_payment] },
        },
      }),
      this.prismaService.consultation.groupBy({
        by: ['doctorId'],
        where: {
          patientId: currentUser.id,
          status: {
            in: [
              ConsultationStatus.pending,
              ConsultationStatus.scheduled,
              ConsultationStatus.completed,
            ],
          },
        },
      }),
    ]);

    const resolvedAvatar = await this.resolveSignedAvatar(user.id, user.avatarUrl);

    return this.mapToResponseDto(user, profile, resolvedAvatar, {
      scansCount,
      doctorsCount: distinctDoctors.length,
      consultationsCount,
    });
  }

  async updateMyProfile(
    currentUser: AuthenticatedUser,
    dto: UpdatePatientProfileDto,
    meta: SessionClientMeta,
  ): Promise<PatientProfileResponseDto> {
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.PATIENT_PROFILE_MANAGE);

    const updatedFields = Object.keys(dto).filter(
      (k) => dto[k as keyof UpdatePatientProfileDto] !== undefined,
    );
    if (updatedFields.length === 0) {
      throw new BadRequestException('Provide at least one patient profile field to update');
    }

    const parsedDob =
      dto.dateOfBirth !== undefined ? new Date(`${dto.dateOfBirth}T00:00:00.000Z`) : undefined;

    await this.prismaService.executeInTransaction(async (tx) => {
      const data: Prisma.PatientProfileUpdateInput = {
        ...(parsedDob !== undefined ? { dateOfBirth: parsedDob } : {}),
        ...(dto.gender !== undefined ? { gender: dto.gender } : {}),
        ...(dto.allergies !== undefined ? { allergies: dto.allergies } : {}),
        ...(dto.medicalConditions !== undefined
          ? { medicalConditions: dto.medicalConditions }
          : {}),
        ...(dto.inheritedConditions !== undefined
          ? { inheritedConditions: dto.inheritedConditions }
          : {}),
        ...(dto.currentMedications !== undefined
          ? { currentMedications: dto.currentMedications }
          : {}),
        ...(dto.notesForDoctor !== undefined ? { notesForDoctor: dto.notesForDoctor } : {}),
      };

      await tx.patientProfile.upsert({
        where: { userId: currentUser.id },
        update: data,
        create: {
          userId: currentUser.id,
          ...(parsedDob !== undefined ? { dateOfBirth: parsedDob } : {}),
          ...(dto.gender !== undefined ? { gender: dto.gender } : {}),
          allergies: dto.allergies ?? [],
          medicalConditions: dto.medicalConditions ?? [],
          inheritedConditions: dto.inheritedConditions ?? [],
          currentMedications: dto.currentMedications ?? null,
          notesForDoctor: dto.notesForDoctor ?? null,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: currentUser.id,
          actorRole: currentUser.role,
          action: 'patients.profile_updated',
          targetType: 'patient_profile',
          targetId: currentUser.id,
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
          // Never log actual medical values — only field names
          metadata: { updatedFields },
        },
      });
    });

    return this.getMyProfile(currentUser);
  }

  async uploadAvatar(
    currentUser: AuthenticatedUser,
    file: Express.Multer.File | undefined,
    meta: SessionClientMeta,
  ): Promise<AvatarUploadResponseDto> {
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.PATIENT_PROFILE_MANAGE);

    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('Avatar image file is required');
    }

    const existingUser = await this.prismaService.user.findUniqueOrThrow({
      where: { id: currentUser.id },
      select: { avatarUrl: true },
    });

    const uploaded = await this.avatarStorage.uploadAvatar(
      currentUser.id,
      file.buffer,
      file.mimetype,
    );

    try {
      await this.prismaService.executeInTransaction(async (tx) => {
        await tx.user.update({
          where: { id: currentUser.id },
          data: { avatarUrl: uploaded.storageKey },
        });

        await tx.auditLog.create({
          data: {
            actorId: currentUser.id,
            actorRole: currentUser.role,
            action: 'patients.avatar_uploaded',
            targetType: 'user',
            targetId: currentUser.id,
            ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
            metadata: { mimeType: uploaded.mimeType, sizeBytes: uploaded.sizeBytes },
          },
        });
      });
    } catch (error: unknown) {
      // Cleanup orphan uploaded object if DB transaction fails
      await this.avatarStorage.deleteAvatar(uploaded.storageKey).catch((cleanupErr: unknown) => {
        this.logger.warn(
          `Failed to clean up avatar object after DB rollback: ${
            cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr)
          }`,
        );
      });
      throw error;
    }

    if (
      existingUser.avatarUrl &&
      existingUser.avatarUrl.startsWith(`avatars/${currentUser.id}/`) &&
      existingUser.avatarUrl !== uploaded.storageKey
    ) {
      await this.avatarStorage.deleteAvatar(existingUser.avatarUrl).catch(() => undefined);
    }

    return uploaded;
  }

  private async resolveSignedAvatar(
    userId: string,
    avatarKey: string | null,
  ): Promise<{ url: string; expiresInSec: number } | null> {
    if (!avatarKey || !avatarKey.startsWith('avatars/')) {
      return null;
    }
    try {
      return await this.avatarStorage.getAvatarReadUrl(userId, avatarKey);
    } catch {
      return null;
    }
  }

  private mapToResponseDto(
    user: {
      id: string;
      email: string;
      fullName: string;
      phone: string | null;
      avatarUrl: string | null;
      locale: PatientProfileResponseDto['locale'];
      timezone: string;
    },
    profile: {
      userId: string;
      dateOfBirth: Date | null;
      gender: PatientProfileResponseDto['gender'];
      allergies: Prisma.JsonValue;
      medicalConditions: Prisma.JsonValue;
      inheritedConditions: Prisma.JsonValue;
      currentMedications: string | null;
      notesForDoctor: string | null;
      updatedAt: Date;
    },
    resolvedAvatar: { url: string; expiresInSec: number } | null,
    stats: { scansCount: number; doctorsCount: number; consultationsCount: number },
  ): PatientProfileResponseDto {
    const toStringList = (val: Prisma.JsonValue): string[] =>
      Array.isArray(val) ? val.filter((v): v is string => typeof v === 'string') : [];

    return {
      userId: profile.userId,
      email: user.email,
      fullName: user.fullName,
      phone: user.phone,
      avatarKey: user.avatarUrl,
      avatarUrl: resolvedAvatar?.url ?? null,
      avatarUrlExpiresInSec: resolvedAvatar?.expiresInSec ?? null,
      locale: user.locale,
      timezone: user.timezone,
      dateOfBirth: profile.dateOfBirth ? profile.dateOfBirth.toISOString().slice(0, 10) : null,
      gender: profile.gender,
      allergies: toStringList(profile.allergies),
      medicalConditions: toStringList(profile.medicalConditions),
      inheritedConditions: toStringList(profile.inheritedConditions),
      currentMedications: profile.currentMedications,
      notesForDoctor: profile.notesForDoctor,
      isProfileComplete: Boolean(profile.dateOfBirth && profile.gender),
      stats,
      updatedAt: profile.updatedAt,
    };
  }
}
