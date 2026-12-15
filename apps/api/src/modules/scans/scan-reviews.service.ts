import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  ScanReviewActionType,
  ScanReviewStatus,
  type AiScanStatus,
  type GeneticDiagnosisFlag,
} from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { verifiedPayment } from '../consultations/consultation-policy';
import { EntitlementService } from '../subscriptions/entitlement.service';
import { ScanAccess } from './scan-access';
import {
  CreateScanReviewDto,
  DoctorPendingScansQuery,
  RETAKE_REASON_TAGS,
  type RetakeReasonTag,
} from './scan.dto';

export interface ScanReviewItem {
  id: string;
  scanId: string;
  actionType: ScanReviewActionType;
  assessmentText: string | null;
  retakeReasons: string[];
  createdAt: Date;
  doctor: {
    id: string;
    fullName: string;
  };
}

export interface DoctorPendingScanItem {
  id: string;
  patientId: string;
  patientName: string;
  createdAt: Date;
  processedAt: Date | null;
  aiStatus: AiScanStatus | null;
  reviewStatus: ScanReviewStatus;
  symptoms: Prisma.JsonValue;
  geneticDiagnosisFlag: GeneticDiagnosisFlag;
  patientNote: string | null;
  imageCount: number;
  latestReview: {
    id: string;
    actionType: ScanReviewActionType;
    assessmentText: string | null;
    retakeReasons: string[];
    createdAt: Date;
  } | null;
}

export interface DoctorPendingScansPage {
  items: DoctorPendingScanItem[];
  total: number;
  page: number;
  limit: number;
}

export interface SubmitScanReviewResult {
  review: ScanReviewItem;
  scanId: string;
  reviewStatus: ScanReviewStatus;
}

export interface ScanReviewsHistoryResponse {
  scanId: string;
  reviewStatus: ScanReviewStatus;
  items: ScanReviewItem[];
}

function normalizeReasons(raw: Prisma.JsonValue): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === 'string');
}

@Injectable()
export class ScanReviewsService {
  constructor(
    private readonly db: PrismaService,
    private readonly access: ScanAccess,
    private readonly entitlements: EntitlementService,
  ) {}

  private async assertVerifiedProDoctor(actor: AuthenticatedUser): Promise<void> {
    if (actor.role !== 'doctor') {
      throw new ForbiddenException('Doctor role required');
    }
    if (actor.doctorVerificationStatus !== 'verified') {
      throw new ForbiddenException('Verified doctor status required');
    }
    const hasPro = await this.entitlements.has(actor.id, 'pro');
    if (!hasPro) {
      throw new ForbiddenException('Active Naillix Pro subscription required');
    }
  }

  /**
   * Lists completed patient scans explicitly linked to the authenticated verified Pro doctor
   * via a verified paid consultation or prior scan review.
   */
  async listPendingForDoctor(
    actor: AuthenticatedUser,
    query: DoctorPendingScansQuery,
  ): Promise<DoctorPendingScansPage> {
    await this.assertVerifiedProDoctor(actor);

    const linkedRows = await this.db.$queryRaw<{ scan_id: string }[]>`
      SELECT DISTINCT scan_id
      FROM (
        SELECT c.scan_id
        FROM consultations c
        JOIN payments p ON ${verifiedPayment}
        WHERE c.doctor_id = ${actor.id}::uuid
          AND c.scan_id IS NOT NULL
          AND c.status IN ('pending', 'scheduled', 'completed')
        UNION
        SELECT sr.scan_id
        FROM scan_reviews sr
        WHERE sr.doctor_id = ${actor.id}::uuid
      ) linked
    `;

    const linkedScanIds = linkedRows.map((row) => row.scan_id);
    if (linkedScanIds.length === 0) {
      return { items: [], total: 0, page: query.page, limit: query.limit };
    }

    const where: Prisma.NailScanWhereInput = {
      id: { in: linkedScanIds },
      deletedAt: null,
      processingState: 'completed',
      reviewStatus: query.reviewStatus ?? ScanReviewStatus.pending,
      ...(query.aiStatus ? { aiStatus: query.aiStatus } : {}),
    };

    const [scans, total] = await this.db.$transaction([
      this.db.nailScan.findMany({
        where,
        select: {
          id: true,
          patientId: true,
          createdAt: true,
          processedAt: true,
          aiStatus: true,
          reviewStatus: true,
          symptoms: true,
          geneticDiagnosisFlag: true,
          patientNote: true,
          patient: { select: { fullName: true } },
          _count: { select: { images: true } },
          reviews: {
            select: {
              id: true,
              actionType: true,
              assessmentText: true,
              retakeReasons: true,
              createdAt: true,
            },
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.db.nailScan.count({ where }),
    ]);

    return {
      items: scans.map((scan) => ({
        id: scan.id,
        patientId: scan.patientId,
        patientName: scan.patient.fullName,
        createdAt: scan.createdAt,
        processedAt: scan.processedAt,
        aiStatus: scan.aiStatus,
        reviewStatus: scan.reviewStatus,
        symptoms: scan.symptoms,
        geneticDiagnosisFlag: scan.geneticDiagnosisFlag,
        patientNote: scan.patientNote,
        imageCount: scan._count.images,
        latestReview: scan.reviews[0]
          ? {
              id: scan.reviews[0].id,
              actionType: scan.reviews[0].actionType,
              assessmentText: scan.reviews[0].assessmentText,
              retakeReasons: normalizeReasons(scan.reviews[0].retakeReasons),
              createdAt: scan.reviews[0].createdAt,
            }
          : null,
      })),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  /**
   * Records a doctor's clinical review or photo retake request for an authorized completed scan.
   * Preserves original AI inference fields immutably and appends an immutable ScanReview + AuditLog.
   */
  async submitReview(
    actor: AuthenticatedUser,
    scanId: string,
    dto: CreateScanReviewDto,
  ): Promise<SubmitScanReviewResult> {
    await this.assertVerifiedProDoctor(actor);

    const trimmedAssessment = dto.assessmentText?.trim() || null;
    const retakeReasons: RetakeReasonTag[] = dto.retakeReasons ?? [];

    if (dto.actionType === ScanReviewActionType.clinical_review) {
      if (!trimmedAssessment) {
        throw new BadRequestException('assessmentText is required for clinical_review');
      }
      if (retakeReasons.length > 0) {
        throw new BadRequestException('retakeReasons must not be supplied for clinical_review');
      }
    } else if (dto.actionType === ScanReviewActionType.retake_request) {
      if (retakeReasons.length === 0) {
        throw new BadRequestException('At least one documented retake reason is required');
      }
      const allowed = new Set<string>(RETAKE_REASON_TAGS);
      if (retakeReasons.some((tag) => !allowed.has(tag))) {
        throw new BadRequestException('Unsupported retake reason tag');
      }
    }

    const nextReviewStatus =
      dto.actionType === ScanReviewActionType.clinical_review
        ? ScanReviewStatus.reviewed
        : ScanReviewStatus.retake_requested;

    const auditAction =
      dto.actionType === ScanReviewActionType.clinical_review
        ? 'scan.reviewed'
        : 'scan.retake_requested';

    return this.db.$transaction(async (tx) => {
      const scope = await this.access.scope(actor, scanId, tx);
      const scan = await tx.nailScan.findFirst({
        where: { AND: [scope, { id: scanId, deletedAt: null }] },
        select: {
          id: true,
          processingState: true,
          reviewStatus: true,
        },
      });

      if (!scan) {
        throw new NotFoundException('Scan not found');
      }

      if (scan.processingState !== 'completed') {
        throw new ConflictException('Only completed scans can be reviewed');
      }

      const created = await tx.scanReview.create({
        data: {
          scanId: scan.id,
          doctorId: actor.id,
          actionType: dto.actionType,
          assessmentText: trimmedAssessment,
          retakeReasons: retakeReasons,
        },
        select: {
          id: true,
          scanId: true,
          actionType: true,
          assessmentText: true,
          retakeReasons: true,
          createdAt: true,
          doctor: { select: { id: true, fullName: true } },
        },
      });

      await tx.nailScan.update({
        where: { id: scan.id },
        data: { reviewStatus: nextReviewStatus },
      });

      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          actorRole: actor.role,
          action: auditAction,
          targetType: 'nail_scan',
          targetId: scan.id,
          metadata: {
            reviewId: created.id,
            actionType: dto.actionType,
            retakeReasonCount: retakeReasons.length,
          },
        },
      });

      return {
        scanId: scan.id,
        reviewStatus: nextReviewStatus,
        review: {
          id: created.id,
          scanId: created.scanId,
          actionType: created.actionType,
          assessmentText: created.assessmentText,
          retakeReasons: normalizeReasons(created.retakeReasons),
          createdAt: created.createdAt,
          doctor: created.doctor,
        },
      };
    });
  }

  /**
   * Returns chronological review history for an authorized owning patient or linked verified Pro doctor.
   */
  async listReviewsForScan(
    actor: AuthenticatedUser,
    scanId: string,
  ): Promise<ScanReviewsHistoryResponse> {
    const scope = await this.access.scope(actor, scanId);
    const scan = await this.db.nailScan.findFirst({
      where: { AND: [scope, { id: scanId, deletedAt: null }] },
      select: {
        id: true,
        reviewStatus: true,
        reviews: {
          select: {
            id: true,
            scanId: true,
            actionType: true,
            assessmentText: true,
            retakeReasons: true,
            createdAt: true,
            doctor: { select: { id: true, fullName: true } },
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        },
      },
    });

    if (!scan) {
      throw new NotFoundException('Scan not found');
    }

    await this.db.auditLog.create({
      data: {
        actorId: actor.id,
        actorRole: actor.role,
        action: 'scan.reviews_viewed',
        targetType: 'nail_scan',
        targetId: scan.id,
      },
    });

    return {
      scanId: scan.id,
      reviewStatus: scan.reviewStatus,
      items: scan.reviews.map((review) => ({
        id: review.id,
        scanId: review.scanId,
        actionType: review.actionType,
        assessmentText: review.assessmentText,
        retakeReasons: normalizeReasons(review.retakeReasons),
        createdAt: review.createdAt,
        doctor: review.doctor,
      })),
    };
  }
}
