import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Prisma, ScanProcessingState } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NotificationQueueService } from '../notifications/notification-queue.service';
import type {
  AdminListAppointmentsQueryDto,
  AdminListScansOpsQueryDto,
  AdminListSubscriptionsQueryDto,
} from './dto/admin.dto';

@Injectable()
export class AdminOperationsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly notificationQueue?: NotificationQueueService,
  ) {}

  /**
   * Lists appointments with operational scheduling & payment status only.
   * Clinical notes, LiveKit video tokens, and scan images are strictly excluded.
   */
  async listAppointments(query: AdminListAppointmentsQueryDto) {
    const page = query.page ?? 1;
    const limit = Math.min(query.limit ?? 20, 100);
    const skip = (page - 1) * limit;

    const where: Prisma.ConsultationWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.type ? { type: query.type } : {}),
      ...(query.doctorId ? { doctorId: query.doctorId } : {}),
      ...(query.patientId ? { patientId: query.patientId } : {}),
      ...(query.from || query.to
        ? {
            scheduledAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
    };

    const [total, items] = await Promise.all([
      this.prisma.consultation.count({ where }),
      this.prisma.consultation.findMany({
        where,
        orderBy: { scheduledAt: 'desc' },
        skip,
        take: limit,
        select: {
          id: true,
          patientId: true,
          doctorId: true,
          type: true,
          status: true,
          scheduledAt: true,
          durationMin: true,
          feeEgp: true,
          bookingVersion: true,
          holdExpiresAt: true,
          startedAt: true,
          completedAt: true,
          canceledAt: true,
          createdAt: true,
          patient: { select: { id: true, fullName: true } },
          doctor: { select: { id: true, fullName: true } },
        },
      }),
    ]);

    return {
      items: items.map((c) => ({
        ...c,
        feeEgp: Number(c.feeEgp).toFixed(2),
      })),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  /**
   * Operational consultation detail — explicitly excludes clinical note contents,
   * LiveKit room tokens, and private scan images.
   */
  async getConsultationOperationalDetail(consultationId: string) {
    const consultation = await this.prisma.consultation.findUnique({
      where: { id: consultationId },
      select: {
        id: true,
        patientId: true,
        doctorId: true,
        type: true,
        status: true,
        scheduledAt: true,
        durationMin: true,
        feeEgp: true,
        bookingVersion: true,
        holdExpiresAt: true,
        startedAt: true,
        completedAt: true,
        canceledAt: true,
        cancellationReason: true,
        createdAt: true,
        updatedAt: true,
        patient: { select: { id: true, fullName: true, status: true } },
        doctor: { select: { id: true, fullName: true, status: true } },
        clinicalNote: { select: { consultationId: true, createdAt: true } },
        rating: { select: { id: true, rating: true, createdAt: true } },
        _count: { select: { videoTickets: true } },
      },
    });

    if (!consultation) {
      throw new NotFoundException('Consultation not found');
    }

    const [payments, auditEvents] = await Promise.all([
      this.prisma.payment.findMany({
        where: { entityType: 'consultation', entityId: consultationId },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          referenceCode: true,
          status: true,
          amountEgp: true,
          refundedAmountEgp: true,
          verifiedAt: true,
          createdAt: true,
        },
      }),
      this.prisma.auditLog.findMany({
        where: { targetId: consultationId },
        orderBy: { createdAt: 'asc' },
        take: 30,
        select: { id: true, action: true, actorRole: true, createdAt: true },
      }),
    ]);

    return {
      id: consultation.id,
      type: consultation.type,
      status: consultation.status,
      scheduledAt: consultation.scheduledAt,
      durationMin: consultation.durationMin,
      feeEgp: Number(consultation.feeEgp).toFixed(2),
      bookingVersion: consultation.bookingVersion,
      holdExpiresAt: consultation.holdExpiresAt,
      startedAt: consultation.startedAt,
      completedAt: consultation.completedAt,
      canceledAt: consultation.canceledAt,
      cancellationReason: consultation.cancellationReason,
      videoAdmissionsCount: consultation._count.videoTickets,
      clinicalNotesPresent: Boolean(consultation.clinicalNote),
      clinicalNotesRecordedAt: consultation.clinicalNote?.createdAt ?? null,
      rating: consultation.rating,
      patient: consultation.patient,
      doctor: consultation.doctor,
      payments: payments.map((p) => ({
        ...p,
        amountEgp: Number(p.amountEgp).toFixed(2),
        refundedAmountEgp: Number(p.refundedAmountEgp).toFixed(2),
      })),
      schedulingHistory: auditEvents,
      createdAt: consultation.createdAt,
      updatedAt: consultation.updatedAt,
    };
  }

  /**
   * AI Scan operational metadata ONLY — strictly excludes patient nail images,
   * AI predictions, condition names, confidence scores, and medical reports.
   */
  async listScansOperational(query: AdminListScansOpsQueryDto) {
    const page = query.page ?? 1;
    const limit = Math.min(query.limit ?? 20, 100);
    const skip = (page - 1) * limit;

    const validStates = new Set<string>(Object.values(ScanProcessingState));
    const stateFilter =
      query.processingState && validStates.has(query.processingState)
        ? (query.processingState as ScanProcessingState)
        : undefined;

    const where: Prisma.NailScanWhereInput = {
      deletedAt: null,
      ...(stateFilter ? { processingState: stateFilter } : {}),
    };

    const [total, scans] = await Promise.all([
      this.prisma.nailScan.count({ where }),
      this.prisma.nailScan.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        select: {
          id: true,
          patientId: true,
          processingState: true,
          attempt: true,
          failureCode: true,
          isReportUnlocked: true,
          processedAt: true,
          createdAt: true,
          _count: { select: { images: true } },
        },
      }),
    ]);

    return {
      items: scans.map((s) => ({
        id: s.id,
        patientId: s.patientId,
        processingState: s.processingState,
        attempt: s.attempt,
        failureCode: s.failureCode,
        reportAvailable: s.processingState === ScanProcessingState.completed,
        reportUnlocked: s.isReportUnlocked,
        retryEligible: s.processingState === ScanProcessingState.failed,
        imagesCount: s._count.images,
        processedAt: s.processedAt,
        createdAt: s.createdAt,
      })),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  async listSubscriptions(query: AdminListSubscriptionsQueryDto) {
    const page = query.page ?? 1;
    const limit = Math.min(query.limit ?? 20, 100);
    const skip = (page - 1) * limit;

    const where: Prisma.SubscriptionWhereInput = {
      ...(query.status ? { status: query.status } : {}),
    };

    const [total, items] = await Promise.all([
      this.prisma.subscription.count({ where }),
      this.prisma.subscription.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        select: {
          id: true,
          userId: true,
          planCode: true,
          status: true,
          currentPeriodStart: true,
          currentPeriodEnd: true,
          canceledAt: true,
          createdAt: true,
          user: { select: { id: true, fullName: true, role: true, status: true } },
          plan: {
            select: {
              code: true,
              nameEn: true,
              nameAr: true,
              priceEgp: true,
              isPriceConfirmed: true,
            },
          },
        },
      }),
    ]);

    return {
      items: items.map((s) => ({
        ...s,
        plan: {
          ...s.plan,
          priceEgp: Number(s.plan.priceEgp).toFixed(2),
        },
      })),
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    };
  }

  /**
   * Read-only summary of background queues, failed AI scans, dead-letter notifications,
   * and open financial reconciliation/settlement issues.
   */
  async getJobsSummary() {
    const [
      failedScansCount,
      queuedScansCount,
      deadLetterNotificationsCount,
      failedRetryableNotificationsCount,
      openSettlementIssuesCount,
      notificationQueueStats,
    ] = await Promise.all([
      this.prisma.nailScan.count({
        where: { processingState: ScanProcessingState.failed, deletedAt: null },
      }),
      this.prisma.nailScan.count({
        where: {
          processingState: { in: [ScanProcessingState.queued, ScanProcessingState.processing] },
          deletedAt: null,
        },
      }),
      this.prisma.notificationDelivery.count({ where: { status: 'dead_letter' } }),
      this.prisma.notificationDelivery.count({ where: { status: 'failed' } }),
      this.prisma.settlementIssue.count(),
      this.notificationQueue
        ? this.notificationQueue.getQueueStats()
        : Promise.resolve({ dispatchWaiting: 0, dispatchFailed: 0, remindersDelayed: 0 }),
    ]);

    return {
      aiScans: {
        queuedOrProcessing: queuedScansCount,
        failed: failedScansCount,
      },
      notifications: {
        queueStats: notificationQueueStats,
        retryableFailedDeliveries: failedRetryableNotificationsCount,
        deadLetterDeliveries: deadLetterNotificationsCount,
      },
      financialReconciliation: {
        openSettlementIssues: openSettlementIssuesCount,
      },
      checkedAt: new Date().toISOString(),
    };
  }
}
