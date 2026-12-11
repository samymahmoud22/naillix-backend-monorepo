import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  ConsultationStatus,
  ConsultationType,
  DoctorVerificationStatus,
  Prisma,
  ScanReviewStatus,
  SubscriptionStatus,
  UserStatus,
} from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import {
  AuthorizationPolicyService,
  PermissionAction,
} from '../../common/policies/authorization-policy.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { currentSubscriptionPeriod } from '../../common/policies/subscription-period';
import {
  AVATAR_OBJECT_STORAGE_PORT,
  IAvatarObjectStoragePort,
} from '../../common/storage/avatar-storage.port';
import type { SessionClientMeta } from '../auth/token-session.service';
import type { AvatarUploadResponseDto } from '../patients/dto/patients.dto';
import type {
  AvailabilitySlotDto,
  AvailabilitySlotResponseDto,
  DoctorOwnProfileResponseDto,
  ListDoctorsQueryDto,
  PaginatedDoctorsResponseDto,
  PublicDoctorDetailDto,
  PublicDoctorSummaryDto,
  UpdateDoctorAvailabilityDto,
  UpdateDoctorProfileDto,
} from './dto/doctors.dto';

@Injectable()
export class DoctorsService {
  private readonly logger = new Logger(DoctorsService.name);

  constructor(
    private readonly prismaService: PrismaService,
    private readonly authorizationPolicy: AuthorizationPolicyService,
    @Inject(AVATAR_OBJECT_STORAGE_PORT)
    private readonly avatarStorage: IAvatarObjectStoragePort,
  ) {}

  async getMyProfile(currentUser: AuthenticatedUser): Promise<DoctorOwnProfileResponseDto> {
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.DOCTOR_ONBOARD_SELF);

    const now = new Date();
    const { startUtc: cairoDayStart, endUtc: cairoDayEnd } = this.getCairoDayBoundsUtc(now);

    const [user, profile, activeSubCount, distinctPatients, pendingScansCount, todayVisitsCount] =
      await Promise.all([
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
        this.prismaService.doctorProfile.upsert({
          where: { userId: currentUser.id },
          update: {},
          create: {
            userId: currentUser.id,
            specialty: 'Dermatology',
            verificationStatus: DoctorVerificationStatus.pending,
          },
          select: {
            userId: true,
            dateOfBirth: true,
            gender: true,
            specialty: true,
            bio: true,
            yearsExperience: true,
            medicalDegree: true,
            university: true,
            licenseNumber: true,
            licenseExpiresAt: true,
            verificationStatus: true,
            verificationNotes: true,
            verifiedAt: true,
            clinicName: true,
            clinicCity: true,
            clinicAddress: true,
            videoFeeEgp: true,
            chatFeeEgp: true,
            clinicFeeEgp: true,
            sessionDurationMin: true,
            ratingAvg: true,
            ratingCount: true,
            updatedAt: true,
            // NEVER select payoutBankIbanEnc
            availabilitySlots: {
              orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
              select: {
                id: true,
                dayOfWeek: true,
                startTime: true,
                endTime: true,
                isAvailable: true,
              },
            },
          },
        }),
        this.prismaService.subscription.count({
          where: {
            userId: currentUser.id,
            planCode: { startsWith: 'naillix_pro' },
            status: { in: [SubscriptionStatus.active, SubscriptionStatus.canceled] },
            currentPeriodEnd: { gt: now },
          },
        }),
        this.prismaService.consultation.groupBy({
          by: ['patientId'],
          where: {
            doctorId: currentUser.id,
            status: { in: [ConsultationStatus.scheduled, ConsultationStatus.completed] },
          },
        }),
        this.prismaService.nailScan.count({
          where: {
            deletedAt: null,
            reviewStatus: ScanReviewStatus.pending,
            consultations: {
              some: {
                doctorId: currentUser.id,
                status: { in: [ConsultationStatus.pending, ConsultationStatus.scheduled] },
              },
            },
          },
        }),
        this.prismaService.consultation.count({
          where: {
            doctorId: currentUser.id,
            status: ConsultationStatus.scheduled,
            scheduledAt: {
              gte: cairoDayStart,
              lt: cairoDayEnd,
            },
          },
        }),
      ]);

    const resolvedAvatar = await this.resolveSignedAvatar(user.id, user.avatarUrl);

    const isProfileComplete = Boolean(
      profile.specialty &&
      profile.medicalDegree &&
      profile.university &&
      profile.clinicName &&
      profile.clinicCity &&
      profile.clinicAddress,
    );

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
      specialty: profile.specialty,
      bio: profile.bio,
      yearsExperience: profile.yearsExperience,
      medicalDegree: profile.medicalDegree,
      university: profile.university,
      licenseNumber: profile.licenseNumber,
      licenseExpiresAt: profile.licenseExpiresAt
        ? profile.licenseExpiresAt.toISOString().slice(0, 10)
        : null,
      verificationStatus: profile.verificationStatus,
      verificationNotes: profile.verificationNotes,
      verifiedAt: profile.verifiedAt,
      clinicName: profile.clinicName,
      clinicCity: profile.clinicCity,
      clinicAddress: profile.clinicAddress,
      fees: {
        videoFeeEgp: Number(profile.videoFeeEgp),
        chatFeeEgp: Number(profile.chatFeeEgp),
        clinicFeeEgp: Number(profile.clinicFeeEgp),
        sessionDurationMin: profile.sessionDurationMin,
      },
      ratingAvg: Number(profile.ratingAvg),
      ratingCount: profile.ratingCount,
      hasActiveProSubscription: activeSubCount > 0,
      isProfileComplete,
      stats: {
        patientsCount: distinctPatients.length,
        pendingScansCount,
        todayVisitsCount,
      },
      availability: profile.availabilitySlots.map((slot) => this.formatSlot(slot)),
      updatedAt: profile.updatedAt,
    };
  }

  async updateMyProfile(
    currentUser: AuthenticatedUser,
    dto: UpdateDoctorProfileDto,
    meta: SessionClientMeta,
  ): Promise<DoctorOwnProfileResponseDto> {
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.DOCTOR_ONBOARD_SELF);

    const updatedFields = Object.keys(dto).filter(
      (k) => dto[k as keyof UpdateDoctorProfileDto] !== undefined,
    );
    if (updatedFields.length === 0) {
      throw new BadRequestException('Provide at least one professional profile field to update');
    }

    const parsedDob =
      dto.dateOfBirth !== undefined ? new Date(`${dto.dateOfBirth}T00:00:00.000Z`) : undefined;
    const parsedLicenseExp =
      dto.licenseExpiresAt === null
        ? null
        : dto.licenseExpiresAt !== undefined
          ? new Date(`${dto.licenseExpiresAt}T00:00:00.000Z`)
          : undefined;

    await this.prismaService.executeInTransaction(async (tx) => {
      await tx.doctorProfile.upsert({
        where: { userId: currentUser.id },
        update: {
          ...(parsedDob !== undefined ? { dateOfBirth: parsedDob } : {}),
          ...(dto.gender !== undefined ? { gender: dto.gender } : {}),
          ...(dto.specialty !== undefined ? { specialty: dto.specialty } : {}),
          ...(dto.bio !== undefined ? { bio: dto.bio } : {}),
          ...(dto.yearsExperience !== undefined ? { yearsExperience: dto.yearsExperience } : {}),
          ...(dto.medicalDegree !== undefined ? { medicalDegree: dto.medicalDegree } : {}),
          ...(dto.university !== undefined ? { university: dto.university } : {}),
          ...(dto.licenseNumber !== undefined ? { licenseNumber: dto.licenseNumber } : {}),
          ...(parsedLicenseExp !== undefined ? { licenseExpiresAt: parsedLicenseExp } : {}),
          ...(dto.clinicName !== undefined ? { clinicName: dto.clinicName } : {}),
          ...(dto.clinicCity !== undefined ? { clinicCity: dto.clinicCity } : {}),
          ...(dto.clinicAddress !== undefined ? { clinicAddress: dto.clinicAddress } : {}),
          ...(dto.videoFeeEgp !== undefined
            ? { videoFeeEgp: new Prisma.Decimal(dto.videoFeeEgp.toFixed(2)) }
            : {}),
          ...(dto.chatFeeEgp !== undefined
            ? { chatFeeEgp: new Prisma.Decimal(dto.chatFeeEgp.toFixed(2)) }
            : {}),
          ...(dto.clinicFeeEgp !== undefined
            ? { clinicFeeEgp: new Prisma.Decimal(dto.clinicFeeEgp.toFixed(2)) }
            : {}),
          ...(dto.sessionDurationMin !== undefined
            ? { sessionDurationMin: dto.sessionDurationMin }
            : {}),
        },
        create: {
          userId: currentUser.id,
          specialty: dto.specialty ?? 'Dermatology',
          verificationStatus: DoctorVerificationStatus.pending,
          ...(parsedDob !== undefined ? { dateOfBirth: parsedDob } : {}),
          ...(dto.gender !== undefined ? { gender: dto.gender } : {}),
          ...(dto.bio !== undefined ? { bio: dto.bio } : {}),
          ...(dto.yearsExperience !== undefined ? { yearsExperience: dto.yearsExperience } : {}),
          ...(dto.medicalDegree !== undefined ? { medicalDegree: dto.medicalDegree } : {}),
          ...(dto.university !== undefined ? { university: dto.university } : {}),
          ...(dto.licenseNumber !== undefined ? { licenseNumber: dto.licenseNumber } : {}),
          ...(parsedLicenseExp !== undefined ? { licenseExpiresAt: parsedLicenseExp } : {}),
          ...(dto.clinicName !== undefined ? { clinicName: dto.clinicName } : {}),
          ...(dto.clinicCity !== undefined ? { clinicCity: dto.clinicCity } : {}),
          ...(dto.clinicAddress !== undefined ? { clinicAddress: dto.clinicAddress } : {}),
          ...(dto.videoFeeEgp !== undefined
            ? { videoFeeEgp: new Prisma.Decimal(dto.videoFeeEgp.toFixed(2)) }
            : {}),
          ...(dto.chatFeeEgp !== undefined
            ? { chatFeeEgp: new Prisma.Decimal(dto.chatFeeEgp.toFixed(2)) }
            : {}),
          ...(dto.clinicFeeEgp !== undefined
            ? { clinicFeeEgp: new Prisma.Decimal(dto.clinicFeeEgp.toFixed(2)) }
            : {}),
          ...(dto.sessionDurationMin !== undefined
            ? { sessionDurationMin: dto.sessionDurationMin }
            : {}),
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: currentUser.id,
          actorRole: currentUser.role,
          action: 'doctors.profile_updated',
          targetType: 'doctor_profile',
          targetId: currentUser.id,
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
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
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.DOCTOR_ONBOARD_SELF);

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
            action: 'doctors.avatar_uploaded',
            targetType: 'user',
            targetId: currentUser.id,
            ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
            metadata: { mimeType: uploaded.mimeType, sizeBytes: uploaded.sizeBytes },
          },
        });
      });
    } catch (error: unknown) {
      await this.avatarStorage.deleteAvatar(uploaded.storageKey).catch((cleanupErr: unknown) => {
        this.logger.warn(
          `Failed to clean up doctor avatar after DB rollback: ${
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

  async getMyAvailability(currentUser: AuthenticatedUser): Promise<{
    timezone: string;
    slots: AvailabilitySlotResponseDto[];
  }> {
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.DOCTOR_ONBOARD_SELF);

    const [user, slots] = await Promise.all([
      this.prismaService.user.findUniqueOrThrow({
        where: { id: currentUser.id },
        select: { timezone: true },
      }),
      this.prismaService.doctorAvailability.findMany({
        where: { doctorId: currentUser.id },
        orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
        select: {
          id: true,
          dayOfWeek: true,
          startTime: true,
          endTime: true,
          isAvailable: true,
        },
      }),
    ]);

    return {
      timezone: user.timezone,
      slots: slots.map((s) => this.formatSlot(s)),
    };
  }

  async updateMyAvailability(
    currentUser: AuthenticatedUser,
    dto: UpdateDoctorAvailabilityDto,
    meta: SessionClientMeta,
  ): Promise<{
    timezone: string;
    slots: AvailabilitySlotResponseDto[];
  }> {
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.DOCTOR_ONBOARD_SELF);

    this.validateAvailabilitySlots(dto.slots);

    await this.prismaService.executeInTransaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id=${currentUser.id}::uuid FOR UPDATE`;
      if (dto.timezone !== undefined) {
        await tx.user.update({
          where: { id: currentUser.id },
          data: { timezone: dto.timezone },
        });
      }

      await tx.doctorAvailability.deleteMany({
        where: { doctorId: currentUser.id },
      });

      if (dto.slots.length > 0) {
        await tx.doctorAvailability.createMany({
          data: dto.slots.map((slot) => ({
            doctorId: currentUser.id,
            dayOfWeek: slot.dayOfWeek,
            startTime: new Date(`1970-01-01T${slot.startTime}:00.000Z`),
            endTime: new Date(`1970-01-01T${slot.endTime}:00.000Z`),
            isAvailable: slot.isAvailable ?? true,
          })),
        });
      }

      await tx.auditLog.create({
        data: {
          actorId: currentUser.id,
          actorRole: currentUser.role,
          action: 'doctors.availability_updated',
          targetType: 'doctor_availability',
          targetId: currentUser.id,
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
          metadata: { slotsCount: dto.slots.length },
        },
      });
    });

    return this.getMyAvailability(currentUser);
  }

  /**
   * Public / Authenticated Doctor Directory.
   * Strictly returns ONLY verified, active, email-verified doctors with active Naillix Pro subscriptions.
   * Excludes all private fields (email, phone, licenseNumber, documents, IBAN, verificationNotes).
   */
  async listPublicDirectory(query: ListDoctorsQueryDto): Promise<PaginatedDoctorsResponseDto> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;
    const skip = (page - 1) * limit;
    const now = new Date();

    const where = this.buildEligibleDoctorWhere(query, now);

    const orderBy: Prisma.DoctorProfileOrderByWithRelationInput[] =
      query.sort === 'best_price'
        ? [{ videoFeeEgp: 'asc' }, { ratingAvg: 'desc' }]
        : query.sort === 'experience'
          ? [{ yearsExperience: 'desc' }, { ratingAvg: 'desc' }]
          : [{ ratingAvg: 'desc' }, { ratingCount: 'desc' }];

    const [rows, total] = await Promise.all([
      this.prismaService.doctorProfile.findMany({
        where,
        orderBy,
        skip,
        take: limit,
        select: {
          userId: true,
          specialty: true,
          bio: true,
          yearsExperience: true,
          medicalDegree: true,
          university: true,
          clinicName: true,
          clinicCity: true,
          clinicAddress: true,
          videoFeeEgp: true,
          chatFeeEgp: true,
          clinicFeeEgp: true,
          sessionDurationMin: true,
          ratingAvg: true,
          ratingCount: true,
          user: {
            select: {
              fullName: true,
              avatarUrl: true,
            },
          },
          availabilitySlots: {
            where: { isAvailable: true },
            orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
            select: {
              id: true,
              dayOfWeek: true,
              startTime: true,
              endTime: true,
              isAvailable: true,
            },
          },
        },
      }),
      this.prismaService.doctorProfile.count({ where }),
    ]);

    const items: PublicDoctorSummaryDto[] = await Promise.all(
      rows.map(async (row) => {
        const resolvedAvatar = await this.resolveSignedAvatar(row.userId, row.user.avatarUrl);
        return this.mapToPublicSummary(row, resolvedAvatar?.url ?? null);
      }),
    );

    return {
      items,
      meta: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  }

  async getPublicDoctorById(doctorId: string): Promise<PublicDoctorDetailDto> {
    const now = new Date();
    const eligibleWhere = this.buildEligibleDoctorWhere({}, now);

    const doctor = await this.prismaService.doctorProfile.findFirst({
      where: {
        AND: [{ userId: doctorId }, eligibleWhere],
      },
      select: {
        userId: true,
        specialty: true,
        bio: true,
        yearsExperience: true,
        medicalDegree: true,
        university: true,
        clinicName: true,
        clinicCity: true,
        clinicAddress: true,
        videoFeeEgp: true,
        chatFeeEgp: true,
        clinicFeeEgp: true,
        sessionDurationMin: true,
        ratingAvg: true,
        ratingCount: true,
        user: {
          select: {
            fullName: true,
            avatarUrl: true,
            timezone: true,
            receivedRatings: {
              orderBy: { createdAt: 'desc' },
              take: 5,
              select: {
                rating: true,
                comment: true,
                createdAt: true,
                patient: {
                  select: { fullName: true },
                },
              },
            },
          },
        },
        availabilitySlots: {
          where: { isAvailable: true },
          orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
          select: {
            id: true,
            dayOfWeek: true,
            startTime: true,
            endTime: true,
            isAvailable: true,
          },
        },
      },
    });

    if (!doctor) {
      throw new NotFoundException('Doctor not found');
    }

    const resolvedAvatar = await this.resolveSignedAvatar(doctor.userId, doctor.user.avatarUrl);
    const summary = this.mapToPublicSummary(doctor, resolvedAvatar?.url ?? null);

    return {
      ...summary,
      timezone: doctor.user.timezone,
      recentReviews: doctor.user.receivedRatings.map((r) => ({
        authorDisplay: this.anonymizeReviewerName(r.patient.fullName),
        rating: r.rating,
        comment: r.comment,
        createdAt: r.createdAt,
      })),
    };
  }

  // --------------------------------------------------------------------------
  // Validation & Mapping Helpers
  // --------------------------------------------------------------------------

  validateAvailabilitySlots(slots: AvailabilitySlotDto[]): void {
    const slotsByDay = new Map<number, Array<{ startMin: number; endMin: number }>>();

    for (const slot of slots) {
      const startMin = this.hhMmToMinutes(slot.startTime);
      const endMin = this.hhMmToMinutes(slot.endTime);

      if (endMin <= startMin) {
        throw new BadRequestException(
          `Invalid availability range on day ${slot.dayOfWeek}: endTime (${slot.endTime}) must be after startTime (${slot.startTime})`,
        );
      }

      const dayList = slotsByDay.get(slot.dayOfWeek) ?? [];
      dayList.push({ startMin, endMin });
      slotsByDay.set(slot.dayOfWeek, dayList);
    }

    for (const [day, daySlots] of slotsByDay.entries()) {
      daySlots.sort((a, b) => a.startMin - b.startMin);
      for (let i = 1; i < daySlots.length; i++) {
        const prev = daySlots[i - 1];
        const curr = daySlots[i];
        if (curr.startMin === prev.startMin && curr.endMin === prev.endMin) {
          throw new BadRequestException(`Duplicate availability slot detected on day ${day}`);
        }
        if (curr.startMin < prev.endMin) {
          throw new BadRequestException({
            statusCode: 400,
            error: 'OVERLAPPING_AVAILABILITY',
            message: `Overlapping availability intervals detected on day ${day}`,
          });
        }
      }
    }
  }

  buildEligibleDoctorWhere(query: ListDoctorsQueryDto, now: Date): Prisma.DoctorProfileWhereInput {
    const andFilters: Prisma.DoctorProfileWhereInput[] = [
      { verificationStatus: DoctorVerificationStatus.verified },
      {
        user: {
          role: 'doctor',
          status: UserStatus.active,
          deletedAt: null,
          emailVerifiedAt: { not: null },
          subscriptions: {
            some: {
              planCode: { startsWith: 'naillix_pro' },
              ...currentSubscriptionPeriod(now),
            },
          },
        },
      },
    ];

    if (query.q) {
      andFilters.push({
        OR: [
          { user: { fullName: { contains: query.q, mode: 'insensitive' } } },
          { specialty: { contains: query.q, mode: 'insensitive' } },
          { clinicName: { contains: query.q, mode: 'insensitive' } },
          { clinicCity: { contains: query.q, mode: 'insensitive' } },
        ],
      });
    }

    if (query.specialty) {
      andFilters.push({
        specialty: { equals: query.specialty, mode: 'insensitive' },
      });
    }

    if (query.location) {
      andFilters.push({
        OR: [
          { clinicCity: { contains: query.location, mode: 'insensitive' } },
          { clinicAddress: { contains: query.location, mode: 'insensitive' } },
        ],
      });
    }

    if (query.consultationType === ConsultationType.clinic) {
      andFilters.push({
        clinicAddress: { not: null },
      });
    }

    if (query.minRating !== undefined) {
      andFilters.push({
        ratingAvg: { gte: new Prisma.Decimal(query.minRating.toFixed(2)) },
      });
    }

    if (query.minFee !== undefined || query.maxFee !== undefined) {
      const feeCond: Prisma.DecimalFilter = {
        ...(query.minFee !== undefined ? { gte: new Prisma.Decimal(query.minFee.toFixed(2)) } : {}),
        ...(query.maxFee !== undefined ? { lte: new Prisma.Decimal(query.maxFee.toFixed(2)) } : {}),
      };
      if (query.consultationType === ConsultationType.chat) {
        andFilters.push({ chatFeeEgp: feeCond });
      } else if (query.consultationType === ConsultationType.clinic) {
        andFilters.push({ clinicFeeEgp: feeCond });
      } else {
        andFilters.push({ videoFeeEgp: feeCond });
      }
    }

    if (query.availableToday) {
      const cairoDow = this.getCairoDayOfWeek(now);
      andFilters.push({
        availabilitySlots: {
          some: {
            dayOfWeek: cairoDow,
            isAvailable: true,
          },
        },
      });
    }

    return { AND: andFilters };
  }

  private mapToPublicSummary(
    row: {
      userId: string;
      specialty: string;
      bio: string | null;
      yearsExperience: number;
      medicalDegree: string | null;
      university: string | null;
      clinicName: string | null;
      clinicCity: string | null;
      clinicAddress: string | null;
      videoFeeEgp: Prisma.Decimal;
      chatFeeEgp: Prisma.Decimal;
      clinicFeeEgp: Prisma.Decimal;
      sessionDurationMin: number;
      ratingAvg: Prisma.Decimal;
      ratingCount: number;
      user: { fullName: string; avatarUrl: string | null };
      availabilitySlots: Array<{
        id: string;
        dayOfWeek: number;
        startTime: Date;
        endTime: Date;
        isAvailable: boolean;
      }>;
    },
    avatarUrl: string | null,
  ): PublicDoctorSummaryDto {
    const supportedConsultationTypes: ConsultationType[] = [
      ConsultationType.video,
      ConsultationType.chat,
      ...(row.clinicAddress ? [ConsultationType.clinic] : []),
    ];

    return {
      id: row.userId,
      fullName: row.user.fullName,
      avatarUrl,
      specialty: row.specialty,
      bio: row.bio,
      yearsExperience: row.yearsExperience,
      medicalDegree: row.medicalDegree,
      university: row.university,
      verified: true,
      clinicName: row.clinicName,
      clinicCity: row.clinicCity,
      clinicAddress: row.clinicAddress,
      supportedConsultationTypes,
      fees: {
        videoFeeEgp: Number(row.videoFeeEgp),
        chatFeeEgp: Number(row.chatFeeEgp),
        clinicFeeEgp: Number(row.clinicFeeEgp),
        sessionDurationMin: row.sessionDurationMin,
      },
      ratingAvg: Number(row.ratingAvg),
      ratingCount: row.ratingCount,
      availability: row.availabilitySlots.map((slot) => this.formatSlot(slot)),
    };
  }

  private anonymizeReviewerName(fullName: string): string {
    const parts = fullName.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return 'Patient';
    if (parts.length === 1) return parts[0];
    return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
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

  private formatSlot(slot: {
    id: string;
    dayOfWeek: number;
    startTime: Date;
    endTime: Date;
    isAvailable: boolean;
  }): AvailabilitySlotResponseDto {
    return {
      id: slot.id,
      dayOfWeek: slot.dayOfWeek,
      startTime: slot.startTime.toISOString().slice(11, 16),
      endTime: slot.endTime.toISOString().slice(11, 16),
      isAvailable: slot.isAvailable,
    };
  }

  private hhMmToMinutes(hhMm: string): number {
    const [hours, minutes] = hhMm.split(':').map(Number);
    return hours * 60 + minutes;
  }

  private getCairoDayOfWeek(now: Date): number {
    const weekday = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Africa/Cairo',
      weekday: 'short',
    }).format(now);
    const map: Record<string, number> = {
      Sun: 0,
      Mon: 1,
      Tue: 2,
      Wed: 3,
      Thu: 4,
      Fri: 5,
      Sat: 6,
    };
    return map[weekday] ?? now.getUTCDay();
  }

  private getCairoDayBoundsUtc(now: Date): { startUtc: Date; endUtc: Date } {
    // Africa/Cairo is UTC+2 (no DST in Egypt or handled cleanly via formatted YYYY-MM-DD)
    const cairoDate = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
    const startUtc = new Date(`${cairoDate}T00:00:00+02:00`);
    const endUtc = new Date(startUtc.getTime() + 24 * 60 * 60 * 1000);
    return { startUtc, endUtc };
  }
}
