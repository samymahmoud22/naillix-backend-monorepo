import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  DoctorDocumentType,
  DoctorVerificationStatus,
  DocumentVerificationStatus,
  Prisma,
} from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import {
  AuthorizationPolicyService,
  PermissionAction,
} from '../../common/policies/authorization-policy.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { StorageService } from '../../common/storage/storage.service';
import type { SessionClientMeta } from '../auth/token-session.service';
import {
  AdminListVerificationApplicationsQueryDto,
  AdminPaginatedVerificationApplicationsDto,
  AdminVerificationApplicationDetailDto,
  AdminVerificationApplicationSummaryDto,
  AdminVerifyDoctorDto,
  DoctorVerificationStatusResponseDto,
  VerificationDocumentDownloadDto,
  VerificationDocumentMetadataDto,
  VerificationDocumentUploadResponseDto,
  VerificationHistoryEntryDto,
} from './dto/verification.dto';
import { VerificationNotificationsService } from './verification-notifications.service';
import { ALLOWED_DOC_MIMES_BY_TYPE, VerificationStatePolicy } from './verification-state.policy';

const VERIFICATION_AUDIT_ACTIONS = [
  'doctors.verification_document_uploaded',
  'doctors.verification_document_replaced',
  'doctors.verification_document_accessed',
  'doctors.verification_submitted',
  'doctors.verification_resubmitted',
  'admin.verification_document_accessed',
  'admin.doctor_verification_approved',
  'admin.doctor_verification_changes_requested',
  'admin.doctor_verification_rejected',
] as const;

@Injectable()
export class DoctorVerificationService {
  private readonly logger = new Logger(DoctorVerificationService.name);

  constructor(
    private readonly prismaService: PrismaService,
    private readonly authorizationPolicy: AuthorizationPolicyService,
    private readonly storageService: StorageService,
    private readonly statePolicy: VerificationStatePolicy,
    private readonly notifications: VerificationNotificationsService,
  ) {}

  // --------------------------------------------------------------------------
  // Doctor Self-Service Verification & Document Endpoints
  // --------------------------------------------------------------------------

  async getMyVerificationStatus(
    currentUser: AuthenticatedUser,
  ): Promise<DoctorVerificationStatusResponseDto> {
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.DOCTOR_ONBOARD_SELF);

    const [profile, history] = await Promise.all([
      this.prismaService.doctorProfile.findUnique({
        where: { userId: currentUser.id },
        select: {
          specialty: true,
          medicalDegree: true,
          university: true,
          licenseNumber: true,
          verificationStatus: true,
          verificationNotes: true,
          verificationSubmittedAt: true,
          verificationReviewedAt: true,
          verifiedAt: true,
          verificationVersion: true,
          documents: {
            orderBy: { uploadedAt: 'asc' },
            select: {
              id: true,
              docType: true,
              mimeType: true,
              fileSizeBytes: true,
              status: true,
              reviewNotes: true,
              reviewedAt: true,
              uploadedAt: true,
            },
          },
        },
      }),
      this.fetchVerificationHistory(currentUser.id),
    ]);

    if (!profile) {
      throw new NotFoundException('Doctor profile not found');
    }

    const readiness = this.statePolicy.evaluateApplicationReadiness({
      specialty: profile.specialty,
      medicalDegree: profile.medicalDegree,
      university: profile.university,
      licenseNumber: profile.licenseNumber,
      docs: profile.documents,
    });

    const canUploadDocuments =
      profile.verificationStatus !== DoctorVerificationStatus.verified &&
      profile.verificationStatus !== DoctorVerificationStatus.suspended;

    const canSubmit =
      profile.verificationStatus === DoctorVerificationStatus.pending &&
      profile.verificationSubmittedAt === null &&
      readiness.isComplete;

    const canResubmit =
      (profile.verificationStatus === DoctorVerificationStatus.changes_requested ||
        profile.verificationStatus === DoctorVerificationStatus.rejected) &&
      readiness.isComplete;

    return {
      verificationStatus: profile.verificationStatus,
      verificationNotes: profile.verificationNotes,
      verificationSubmittedAt: profile.verificationSubmittedAt,
      verificationReviewedAt: profile.verificationReviewedAt,
      verifiedAt: profile.verifiedAt,
      verificationVersion: profile.verificationVersion,
      isApplicationComplete: readiness.isComplete,
      missingProfileFields: readiness.missingProfileFields,
      missingDocTypes: readiness.missingDocTypes,
      rejectedDocTypes: readiness.rejectedDocTypes,
      canUploadDocuments,
      canSubmit,
      canResubmit,
      documents: profile.documents,
      history,
    };
  }

  async listMyDocuments(
    currentUser: AuthenticatedUser,
  ): Promise<VerificationDocumentMetadataDto[]> {
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.DOCTOR_ONBOARD_SELF);

    return this.prismaService.doctorDocument.findMany({
      where: { doctorId: currentUser.id },
      orderBy: { uploadedAt: 'asc' },
      select: {
        id: true,
        docType: true,
        mimeType: true,
        fileSizeBytes: true,
        status: true,
        reviewNotes: true,
        reviewedAt: true,
        uploadedAt: true,
      },
    });
  }

  async uploadMyDocument(
    currentUser: AuthenticatedUser,
    docType: DoctorDocumentType,
    file: Express.Multer.File | undefined,
    meta: SessionClientMeta,
  ): Promise<VerificationDocumentUploadResponseDto> {
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.DOCTOR_ONBOARD_SELF);

    const profile = await this.prismaService.doctorProfile.findUnique({
      where: { userId: currentUser.id },
      select: { userId: true, verificationStatus: true },
    });

    if (!profile) {
      throw new NotFoundException('Doctor profile not found');
    }

    this.statePolicy.assertCanModifyDocument(profile.verificationStatus);

    const existingDoc = await this.prismaService.doctorDocument.findUnique({
      where: {
        doctorId_docType: {
          doctorId: currentUser.id,
          docType,
        },
      },
      select: { id: true, fileUrl: true },
    });

    const uploaded = await this.storageService.uploadPrivateDocument({
      userId: currentUser.id,
      folder: 'verification-docs',
      buffer: file?.buffer ?? Buffer.alloc(0),
      claimedMimeType: file?.mimetype,
      allowedMimeTypes: ALLOWED_DOC_MIMES_BY_TYPE[docType],
    });

    const now = new Date();
    let savedDoc: VerificationDocumentMetadataDto;

    try {
      savedDoc = await this.prismaService.executeInTransaction(async (tx) => {
        const upserted = await tx.doctorDocument.upsert({
          where: {
            doctorId_docType: {
              doctorId: currentUser.id,
              docType,
            },
          },
          update: {
            fileUrl: uploaded.storageKey,
            mimeType: uploaded.mimeType,
            fileSizeBytes: uploaded.sizeBytes,
            status: DocumentVerificationStatus.pending,
            reviewNotes: null,
            reviewedAt: null,
            uploadedAt: now,
          },
          create: {
            doctorId: currentUser.id,
            docType,
            fileUrl: uploaded.storageKey,
            mimeType: uploaded.mimeType,
            fileSizeBytes: uploaded.sizeBytes,
            status: DocumentVerificationStatus.pending,
            uploadedAt: now,
          },
          select: {
            id: true,
            docType: true,
            mimeType: true,
            fileSizeBytes: true,
            status: true,
            reviewNotes: true,
            reviewedAt: true,
            uploadedAt: true,
          },
        });

        await tx.auditLog.create({
          data: {
            actorId: currentUser.id,
            actorRole: currentUser.role,
            action: existingDoc
              ? 'doctors.verification_document_replaced'
              : 'doctors.verification_document_uploaded',
            targetType: 'doctor_verification',
            targetId: currentUser.id,
            ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
            metadata: {
              documentId: upserted.id,
              docType,
              mimeType: uploaded.mimeType,
              fileSizeBytes: uploaded.sizeBytes,
              malwareScanStatus: uploaded.malwareScan.status,
            },
          },
        });

        return upserted;
      });
    } catch (error: unknown) {
      await this.storageService.deleteObject(uploaded.storageKey).catch((cleanupErr: unknown) => {
        this.logger.warn(
          `Failed to clean up verification doc after DB rollback: ${
            cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr)
          }`,
        );
      });
      throw error;
    }

    if (
      existingDoc?.fileUrl &&
      existingDoc.fileUrl.startsWith(`verification-docs/${currentUser.id}/`) &&
      existingDoc.fileUrl !== uploaded.storageKey
    ) {
      await this.storageService.deleteObject(existingDoc.fileUrl).catch(() => undefined);
    }

    return {
      ...savedDoc,
      malwareScanStatus: uploaded.malwareScan.status,
    };
  }

  async getMyDocumentDownloadUrl(
    currentUser: AuthenticatedUser,
    docType: DoctorDocumentType,
    meta: SessionClientMeta,
  ): Promise<VerificationDocumentDownloadDto> {
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.DOCTOR_ONBOARD_SELF);

    const doc = await this.prismaService.doctorDocument.findUnique({
      where: {
        doctorId_docType: {
          doctorId: currentUser.id,
          docType,
        },
      },
      select: {
        id: true,
        doctorId: true,
        docType: true,
        fileUrl: true,
        mimeType: true,
      },
    });

    if (!doc) {
      throw new NotFoundException(`Verification document '${docType}' not found`);
    }

    this.authorizationPolicy.assertSelf(currentUser, doc.doctorId, 'verification document');

    const ext =
      doc.mimeType === 'application/pdf' ? 'pdf' : doc.mimeType === 'image/png' ? 'png' : 'jpg';
    const presigned = await this.storageService.getPresignedDownloadUrl(
      doc.fileUrl,
      currentUser.id,
      {
        expectedFolder: 'verification-docs',
        forceAttachment: true,
        responseContentType: doc.mimeType ?? undefined,
        downloadFilename: `${doc.docType}.${ext}`,
      },
    );

    await this.prismaService.auditLog.create({
      data: {
        actorId: currentUser.id,
        actorRole: currentUser.role,
        action: 'doctors.verification_document_accessed',
        targetType: 'doctor_verification',
        targetId: currentUser.id,
        ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
        metadata: {
          documentId: doc.id,
          docType: doc.docType,
        },
      },
    });

    return {
      documentId: doc.id,
      docType: doc.docType,
      mimeType: doc.mimeType,
      presignedUrl: presigned.url,
      expiresInSec: presigned.expiresInSec,
    };
  }

  async submitApplication(
    currentUser: AuthenticatedUser,
    meta: SessionClientMeta,
  ): Promise<DoctorVerificationStatusResponseDto> {
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.DOCTOR_ONBOARD_SELF);

    const doctor = await this.prismaService.executeInTransaction(async (tx) => {
      const profile = await tx.doctorProfile.findUnique({
        where: { userId: currentUser.id },
        select: {
          userId: true,
          specialty: true,
          medicalDegree: true,
          university: true,
          licenseNumber: true,
          verificationStatus: true,
          verificationSubmittedAt: true,
          verificationVersion: true,
          user: { select: { email: true, fullName: true } },
          documents: {
            select: { docType: true, status: true },
          },
        },
      });

      if (!profile) {
        throw new NotFoundException('Doctor profile not found');
      }

      this.statePolicy.assertCanSubmit({
        currentStatus: profile.verificationStatus,
        verificationSubmittedAt: profile.verificationSubmittedAt,
        profile: {
          specialty: profile.specialty,
          medicalDegree: profile.medicalDegree,
          university: profile.university,
          licenseNumber: profile.licenseNumber,
          docs: profile.documents,
        },
      });

      const now = new Date();
      const updated = await tx.doctorProfile.updateMany({
        where: {
          userId: currentUser.id,
          verificationStatus: DoctorVerificationStatus.pending,
          verificationSubmittedAt: null,
          verificationVersion: profile.verificationVersion,
        },
        data: {
          verificationSubmittedAt: now,
          verificationNotes: null,
          verificationVersion: { increment: 1 },
        },
      });

      if (updated.count !== 1) {
        throw new ConflictException({
          statusCode: 409,
          error: 'CONCURRENT_VERIFICATION_UPDATE',
          message: 'Verification state changed concurrently; please refresh and retry',
        });
      }

      await tx.auditLog.create({
        data: {
          actorId: currentUser.id,
          actorRole: currentUser.role,
          action: 'doctors.verification_submitted',
          targetType: 'doctor_verification',
          targetId: currentUser.id,
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
          metadata: {
            previousStatus: profile.verificationStatus,
            newStatus: DoctorVerificationStatus.pending,
            verificationVersion: profile.verificationVersion + 1,
          },
        },
      });

      return profile.user;
    });

    await this.notifications.notifyVerificationEvent({
      doctorUserId: currentUser.id,
      email: doctor.email,
      fullName: doctor.fullName,
      event: 'submitted',
    });

    return this.getMyVerificationStatus(currentUser);
  }

  async resubmitApplication(
    currentUser: AuthenticatedUser,
    meta: SessionClientMeta,
  ): Promise<DoctorVerificationStatusResponseDto> {
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.DOCTOR_ONBOARD_SELF);

    const doctor = await this.prismaService.executeInTransaction(async (tx) => {
      const profile = await tx.doctorProfile.findUnique({
        where: { userId: currentUser.id },
        select: {
          userId: true,
          specialty: true,
          medicalDegree: true,
          university: true,
          licenseNumber: true,
          verificationStatus: true,
          verificationVersion: true,
          user: { select: { email: true, fullName: true } },
          documents: {
            select: { docType: true, status: true },
          },
        },
      });

      if (!profile) {
        throw new NotFoundException('Doctor profile not found');
      }

      this.statePolicy.assertCanResubmit({
        currentStatus: profile.verificationStatus,
        profile: {
          specialty: profile.specialty,
          medicalDegree: profile.medicalDegree,
          university: profile.university,
          licenseNumber: profile.licenseNumber,
          docs: profile.documents,
        },
      });

      const now = new Date();
      const updated = await tx.doctorProfile.updateMany({
        where: {
          userId: currentUser.id,
          verificationStatus: profile.verificationStatus,
          verificationVersion: profile.verificationVersion,
        },
        data: {
          verificationStatus: DoctorVerificationStatus.pending,
          verificationSubmittedAt: now,
          verificationNotes: null,
          verifiedAt: null,
          verificationVersion: { increment: 1 },
        },
      });

      if (updated.count !== 1) {
        throw new ConflictException({
          statusCode: 409,
          error: 'CONCURRENT_VERIFICATION_UPDATE',
          message: 'Verification state changed concurrently; please refresh and retry',
        });
      }

      await tx.auditLog.create({
        data: {
          actorId: currentUser.id,
          actorRole: currentUser.role,
          action: 'doctors.verification_resubmitted',
          targetType: 'doctor_verification',
          targetId: currentUser.id,
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
          metadata: {
            previousStatus: profile.verificationStatus,
            newStatus: DoctorVerificationStatus.pending,
            verificationVersion: profile.verificationVersion + 1,
          },
        },
      });

      return profile.user;
    });

    await this.notifications.notifyVerificationEvent({
      doctorUserId: currentUser.id,
      email: doctor.email,
      fullName: doctor.fullName,
      event: 'submitted',
    });

    return this.getMyVerificationStatus(currentUser);
  }

  async getMyVerificationHistory(
    currentUser: AuthenticatedUser,
  ): Promise<VerificationHistoryEntryDto[]> {
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.DOCTOR_ONBOARD_SELF);
    return this.fetchVerificationHistory(currentUser.id);
  }

  // --------------------------------------------------------------------------
  // Admin Doctor Verification Endpoints (Phase 06 Scope Only)
  // --------------------------------------------------------------------------

  async adminListApplications(
    currentUser: AuthenticatedUser,
    query: AdminListVerificationApplicationsQueryDto,
  ): Promise<AdminPaginatedVerificationApplicationsDto> {
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.ADMIN_MANAGE_PLATFORM);

    const page = query.page ?? 1;
    const limit = query.limit ?? 10;
    const skip = (page - 1) * limit;

    const andFilters: Prisma.DoctorProfileWhereInput[] = [{ user: { deletedAt: null } }];

    if (query.status) {
      andFilters.push({ verificationStatus: query.status });
    }

    if (query.submittedOnly) {
      andFilters.push({ verificationSubmittedAt: { not: null } });
    }

    if (query.q) {
      andFilters.push({
        OR: [
          { user: { fullName: { contains: query.q, mode: 'insensitive' } } },
          { user: { email: { contains: query.q, mode: 'insensitive' } } },
          { specialty: { contains: query.q, mode: 'insensitive' } },
          { clinicCity: { contains: query.q, mode: 'insensitive' } },
        ],
      });
    }

    const where: Prisma.DoctorProfileWhereInput = { AND: andFilters };

    const [rows, total] = await Promise.all([
      this.prismaService.doctorProfile.findMany({
        where,
        orderBy: [
          { verificationSubmittedAt: { sort: 'desc', nulls: 'last' } },
          { updatedAt: 'desc' },
        ],
        skip,
        take: limit,
        select: {
          userId: true,
          specialty: true,
          medicalDegree: true,
          university: true,
          licenseNumber: true,
          yearsExperience: true,
          clinicCity: true,
          verificationStatus: true,
          verificationSubmittedAt: true,
          verificationReviewedAt: true,
          verifiedAt: true,
          user: {
            select: {
              fullName: true,
              email: true,
            },
          },
          documents: {
            select: { docType: true, status: true },
          },
        },
      }),
      this.prismaService.doctorProfile.count({ where }),
    ]);

    const items: AdminVerificationApplicationSummaryDto[] = rows.map((row) => {
      const readiness = this.statePolicy.evaluateApplicationReadiness({
        specialty: row.specialty,
        medicalDegree: row.medicalDegree,
        university: row.university,
        licenseNumber: row.licenseNumber,
        docs: row.documents,
      });

      return {
        doctorId: row.userId,
        fullName: row.user.fullName,
        email: row.user.email,
        specialty: row.specialty,
        yearsExperience: row.yearsExperience,
        clinicCity: row.clinicCity,
        verificationStatus: row.verificationStatus,
        verificationSubmittedAt: row.verificationSubmittedAt,
        verificationReviewedAt: row.verificationReviewedAt,
        verifiedAt: row.verifiedAt,
        documentsCount: row.documents.length,
        isApplicationComplete: readiness.isComplete,
      };
    });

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

  async adminGetApplicationDetail(
    currentUser: AuthenticatedUser,
    doctorId: string,
  ): Promise<AdminVerificationApplicationDetailDto> {
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.ADMIN_MANAGE_PLATFORM);

    const [profile, history] = await Promise.all([
      this.prismaService.doctorProfile.findFirst({
        where: {
          userId: doctorId,
          user: { deletedAt: null },
        },
        select: {
          userId: true,
          specialty: true,
          bio: true,
          yearsExperience: true,
          medicalDegree: true,
          university: true,
          licenseNumber: true,
          licenseExpiresAt: true,
          clinicName: true,
          clinicCity: true,
          clinicAddress: true,
          verificationStatus: true,
          verificationNotes: true,
          verificationSubmittedAt: true,
          verificationReviewedAt: true,
          verifiedAt: true,
          verificationVersion: true,
          user: {
            select: {
              fullName: true,
              email: true,
              phone: true,
            },
          },
          documents: {
            orderBy: { uploadedAt: 'asc' },
            select: {
              id: true,
              docType: true,
              mimeType: true,
              fileSizeBytes: true,
              status: true,
              reviewNotes: true,
              reviewedAt: true,
              uploadedAt: true,
            },
          },
        },
      }),
      this.fetchVerificationHistory(doctorId),
    ]);

    if (!profile) {
      throw new NotFoundException('Doctor verification application not found');
    }

    const readiness = this.statePolicy.evaluateApplicationReadiness({
      specialty: profile.specialty,
      medicalDegree: profile.medicalDegree,
      university: profile.university,
      licenseNumber: profile.licenseNumber,
      docs: profile.documents,
    });

    return {
      doctorId: profile.userId,
      fullName: profile.user.fullName,
      email: profile.user.email,
      phone: profile.user.phone,
      specialty: profile.specialty,
      bio: profile.bio,
      yearsExperience: profile.yearsExperience,
      medicalDegree: profile.medicalDegree,
      university: profile.university,
      licenseNumber: profile.licenseNumber,
      licenseExpiresAt: profile.licenseExpiresAt
        ? profile.licenseExpiresAt.toISOString().slice(0, 10)
        : null,
      clinicName: profile.clinicName,
      clinicCity: profile.clinicCity,
      clinicAddress: profile.clinicAddress,
      verificationStatus: profile.verificationStatus,
      verificationNotes: profile.verificationNotes,
      verificationSubmittedAt: profile.verificationSubmittedAt,
      verificationReviewedAt: profile.verificationReviewedAt,
      verifiedAt: profile.verifiedAt,
      verificationVersion: profile.verificationVersion,
      documentsCount: profile.documents.length,
      isApplicationComplete: readiness.isComplete,
      missingProfileFields: readiness.missingProfileFields,
      missingDocTypes: readiness.missingDocTypes,
      rejectedDocTypes: readiness.rejectedDocTypes,
      documents: profile.documents,
      history,
    };
  }

  async adminGetDocumentDownloadUrl(
    currentUser: AuthenticatedUser,
    doctorId: string,
    documentId: string,
    meta: SessionClientMeta,
  ): Promise<VerificationDocumentDownloadDto> {
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.ADMIN_MANAGE_PLATFORM);

    const doc = await this.prismaService.doctorDocument.findFirst({
      where: {
        id: documentId,
        doctorId,
      },
      select: {
        id: true,
        docType: true,
        fileUrl: true,
        mimeType: true,
      },
    });

    if (!doc) {
      throw new NotFoundException('Verification document not found for this doctor');
    }

    const ext =
      doc.mimeType === 'application/pdf' ? 'pdf' : doc.mimeType === 'image/png' ? 'png' : 'jpg';
    const presigned = await this.storageService.getPresignedDownloadUrl(
      doc.fileUrl,
      currentUser.id,
      {
        expectedFolder: 'verification-docs',
        skipOwnershipCheck: true,
        forceAttachment: true,
        responseContentType: doc.mimeType ?? undefined,
        downloadFilename: `${doc.docType}.${ext}`,
      },
    );

    await this.prismaService.auditLog.create({
      data: {
        actorId: currentUser.id,
        actorRole: currentUser.role,
        action: 'admin.verification_document_accessed',
        targetType: 'doctor_verification',
        targetId: doctorId,
        ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
        metadata: {
          documentId: doc.id,
          docType: doc.docType,
        },
      },
    });

    return {
      documentId: doc.id,
      docType: doc.docType,
      mimeType: doc.mimeType,
      presignedUrl: presigned.url,
      expiresInSec: presigned.expiresInSec,
    };
  }

  async adminReviewApplication(
    currentUser: AuthenticatedUser,
    doctorId: string,
    dto: AdminVerifyDoctorDto,
    meta: SessionClientMeta,
  ): Promise<AdminVerificationApplicationDetailDto> {
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.ADMIN_MANAGE_PLATFORM);

    const decisionOutcome = await this.prismaService.executeInTransaction(async (tx) => {
      const profile = await tx.doctorProfile.findFirst({
        where: {
          userId: doctorId,
          user: { deletedAt: null },
        },
        select: {
          userId: true,
          specialty: true,
          medicalDegree: true,
          university: true,
          licenseNumber: true,
          verificationStatus: true,
          verificationSubmittedAt: true,
          verificationVersion: true,
          user: {
            select: { email: true, fullName: true },
          },
          documents: {
            select: { docType: true, status: true },
          },
        },
      });

      if (!profile) {
        throw new NotFoundException('Doctor verification application not found');
      }

      const nextStatus = this.statePolicy.resolveAdminDecisionTransition({
        currentStatus: profile.verificationStatus,
        verificationSubmittedAt: profile.verificationSubmittedAt,
        decision: dto.decision,
        reason: dto.reason,
        profile: {
          specialty: profile.specialty,
          medicalDegree: profile.medicalDegree,
          university: profile.university,
          licenseNumber: profile.licenseNumber,
          docs: profile.documents,
        },
      });

      const now = new Date();
      const normalizedReason = dto.reason?.trim() || null;

      const updated = await tx.doctorProfile.updateMany({
        where: {
          userId: doctorId,
          verificationStatus: profile.verificationStatus,
          verificationVersion: profile.verificationVersion,
        },
        data: {
          verificationStatus: nextStatus,
          verificationNotes: normalizedReason,
          verificationReviewedAt: now,
          verificationReviewedById: currentUser.id,
          verifiedAt: nextStatus === DoctorVerificationStatus.verified ? now : null,
          verificationVersion: { increment: 1 },
        },
      });

      if (updated.count !== 1) {
        throw new ConflictException({
          statusCode: 409,
          error: 'CONFLICTING_VERIFICATION_DECISION',
          message:
            'Verification application was modified concurrently by another review; refresh and retry',
        });
      }

      if (dto.decision === 'approve') {
        await tx.doctorDocument.updateMany({
          where: { doctorId },
          data: {
            status: DocumentVerificationStatus.approved,
            reviewNotes: null,
            reviewedAt: now,
          },
        });
      } else if (dto.rejectedDocTypes && dto.rejectedDocTypes.length > 0) {
        await tx.doctorDocument.updateMany({
          where: {
            doctorId,
            docType: { in: dto.rejectedDocTypes },
          },
          data: {
            status: DocumentVerificationStatus.rejected,
            reviewNotes: normalizedReason,
            reviewedAt: now,
          },
        });
      } else if (dto.decision === 'reject') {
        await tx.doctorDocument.updateMany({
          where: {
            doctorId,
            status: { not: DocumentVerificationStatus.approved },
          },
          data: {
            status: DocumentVerificationStatus.rejected,
            reviewNotes: normalizedReason,
            reviewedAt: now,
          },
        });
      }

      const auditAction =
        dto.decision === 'approve'
          ? 'admin.doctor_verification_approved'
          : dto.decision === 'request_changes'
            ? 'admin.doctor_verification_changes_requested'
            : 'admin.doctor_verification_rejected';

      await tx.auditLog.create({
        data: {
          actorId: currentUser.id,
          actorRole: currentUser.role,
          action: auditAction,
          targetType: 'doctor_verification',
          targetId: doctorId,
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
          metadata: {
            previousStatus: profile.verificationStatus,
            newStatus: nextStatus,
            verificationVersion: profile.verificationVersion + 1,
            ...(normalizedReason ? { reason: normalizedReason } : {}),
            ...(dto.rejectedDocTypes ? { rejectedDocTypes: [...dto.rejectedDocTypes] } : {}),
            ...(dto.checklist
              ? {
                  checklist: {
                    ...(dto.checklist.licenseMatchesRegistry !== undefined
                      ? { licenseMatchesRegistry: dto.checklist.licenseMatchesRegistry }
                      : {}),
                    ...(dto.checklist.identityMatchesNationalId !== undefined
                      ? { identityMatchesNationalId: dto.checklist.identityMatchesNationalId }
                      : {}),
                    ...(dto.checklist.specialtyCertificateValid !== undefined
                      ? { specialtyCertificateValid: dto.checklist.specialtyCertificateValid }
                      : {}),
                  },
                }
              : {}),
          } satisfies Prisma.InputJsonObject,
        },
      });

      return {
        email: profile.user.email,
        fullName: profile.user.fullName,
        reason: normalizedReason,
      };
    });

    const emailEvent =
      dto.decision === 'approve'
        ? 'approved'
        : dto.decision === 'request_changes'
          ? 'changes_requested'
          : 'rejected';

    await this.notifications.notifyVerificationEvent({
      doctorUserId: doctorId,
      email: decisionOutcome.email,
      fullName: decisionOutcome.fullName,
      event: emailEvent,
      reason: decisionOutcome.reason,
    });

    return this.adminGetApplicationDetail(currentUser, doctorId);
  }

  async adminGetVerificationHistory(
    currentUser: AuthenticatedUser,
    doctorId: string,
  ): Promise<VerificationHistoryEntryDto[]> {
    this.authorizationPolicy.assertPermission(currentUser, PermissionAction.ADMIN_MANAGE_PLATFORM);

    const exists = await this.prismaService.doctorProfile.findUnique({
      where: { userId: doctorId },
      select: { userId: true },
    });
    if (!exists) {
      throw new NotFoundException('Doctor verification application not found');
    }

    return this.fetchVerificationHistory(doctorId);
  }

  // --------------------------------------------------------------------------
  // Internal Audit History Mapper
  // --------------------------------------------------------------------------

  private async fetchVerificationHistory(doctorId: string): Promise<VerificationHistoryEntryDto[]> {
    const logs = await this.prismaService.auditLog.findMany({
      where: {
        targetType: 'doctor_verification',
        targetId: doctorId,
        action: { in: [...VERIFICATION_AUDIT_ACTIONS] },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        action: true,
        actorRole: true,
        metadata: true,
        createdAt: true,
      },
    });

    return logs.map((entry) => {
      const meta =
        entry.metadata && typeof entry.metadata === 'object' && !Array.isArray(entry.metadata)
          ? (entry.metadata as Record<string, unknown>)
          : {};

      return {
        id: entry.id,
        action: entry.action,
        actorRole: entry.actorRole,
        previousStatus: typeof meta.previousStatus === 'string' ? meta.previousStatus : null,
        newStatus: typeof meta.newStatus === 'string' ? meta.newStatus : null,
        docType: typeof meta.docType === 'string' ? meta.docType : null,
        reason: typeof meta.reason === 'string' ? meta.reason : null,
        createdAt: entry.createdAt,
      };
    });
  }
}
