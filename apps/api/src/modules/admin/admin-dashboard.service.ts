import { BadRequestException, Injectable } from '@nestjs/common';
import {
  ConsultationStatus,
  DoctorVerificationStatus,
  FinanceKind,
  PaymentEntityType,
  PaymentStatus,
  SettlementStatus,
  SubscriptionStatus,
  UserRole,
  UserStatus,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import type {
  AdminDashboardMetricsDto,
  AdminDateRangeQueryDto,
  AdminFinancialDashboardDto,
} from './dto/admin.dto';

const MAX_WINDOW_DAYS = 366;

@Injectable()
export class AdminDashboardService {
  constructor(private readonly prisma: PrismaService) {}

  resolveBoundedWindow(query: AdminDateRangeQueryDto): { from: Date; to: Date } {
    const now = new Date();
    const to = query.to ? new Date(query.to) : now;
    const from = query.from
      ? new Date(query.from)
      : new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);

    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      throw new BadRequestException('Invalid date range');
    }
    if (from > to) {
      throw new BadRequestException('from must be less than or equal to to');
    }
    const spanDays = (to.getTime() - from.getTime()) / (24 * 60 * 60 * 1000);
    if (spanDays > MAX_WINDOW_DAYS) {
      throw new BadRequestException(`Date range cannot exceed ${MAX_WINDOW_DAYS} days`);
    }
    return { from, to };
  }

  async getOperationalMetrics(query: AdminDateRangeQueryDto): Promise<AdminDashboardMetricsDto> {
    const { from, to } = this.resolveBoundedWindow(query);
    const now = new Date();

    const [
      totalPatients,
      activePatients,
      totalDoctors,
      verifiedDoctors,
      pendingDoctorVerifications,
      suspendedAccounts,
      totalAppointments,
      upcomingAppointments,
      completedConsultations,
      cancelledConsultations,
      totalAiScans,
      activeSubscriptions,
    ] = await Promise.all([
      this.prisma.user.count({
        where: { role: UserRole.patient, deletedAt: null },
      }),
      this.prisma.user.count({
        where: { role: UserRole.patient, status: UserStatus.active, deletedAt: null },
      }),
      this.prisma.user.count({
        where: { role: UserRole.doctor, deletedAt: null },
      }),
      this.prisma.doctorProfile.count({
        where: {
          verificationStatus: DoctorVerificationStatus.verified,
          user: { deletedAt: null },
        },
      }),
      this.prisma.doctorProfile.count({
        where: {
          verificationStatus: DoctorVerificationStatus.pending,
          verificationSubmittedAt: { not: null },
          user: { deletedAt: null },
        },
      }),
      this.prisma.user.count({
        where: { status: UserStatus.suspended, deletedAt: null },
      }),
      this.prisma.consultation.count({
        where: { createdAt: { gte: from, lte: to } },
      }),
      this.prisma.consultation.count({
        where: {
          status: { in: [ConsultationStatus.pending, ConsultationStatus.scheduled] },
          scheduledAt: { gte: now },
        },
      }),
      this.prisma.consultation.count({
        where: {
          status: ConsultationStatus.completed,
          createdAt: { gte: from, lte: to },
        },
      }),
      this.prisma.consultation.count({
        where: {
          status: { in: [ConsultationStatus.canceled, ConsultationStatus.declined] },
          createdAt: { gte: from, lte: to },
        },
      }),
      this.prisma.nailScan.count({
        where: { deletedAt: null, createdAt: { gte: from, lte: to } },
      }),
      this.prisma.subscription.count({
        where: {
          status: { in: [SubscriptionStatus.active, SubscriptionStatus.canceled] },
          currentPeriodEnd: { gt: now },
        },
      }),
    ]);

    return {
      windowFrom: from.toISOString(),
      windowTo: to.toISOString(),
      totalPatients,
      activePatients,
      totalDoctors,
      verifiedDoctors,
      pendingDoctorVerifications,
      suspendedAccounts,
      totalAppointments,
      upcomingAppointments,
      completedConsultations,
      cancelledConsultations,
      totalAiScans,
      activeSubscriptions,
      generatedAt: now.toISOString(),
    };
  }

  /**
   * Financial metrics computed strictly from authoritative verified payment & ledger records.
   * Pending/unverified payments are NEVER counted as revenue.
   */
  async getFinancialMetrics(query: AdminDateRangeQueryDto): Promise<AdminFinancialDashboardDto> {
    const { from, to } = this.resolveBoundedWindow(query);
    const now = new Date();

    const verifiedPaymentWhere = {
      status: { in: [PaymentStatus.successful, PaymentStatus.refunded] },
      verifiedAt: { not: null },
      createdAt: { gte: from, lte: to },
    };

    const [
      verifiedAgg,
      failedCount,
      cancelledCount,
      subAgg,
      consultAgg,
      methodGroups,
      earningAgg,
      commissionAgg,
      pendingSettlementAgg,
      completedSettlementAgg,
      discrepanciesCount,
      dailySeriesRaw,
    ] = await Promise.all([
      this.prisma.payment.aggregate({
        where: verifiedPaymentWhere,
        _count: { _all: true },
        _sum: { amountEgp: true, refundedAmountEgp: true },
      }),
      this.prisma.payment.count({
        where: { status: PaymentStatus.failed, createdAt: { gte: from, lte: to } },
      }),
      this.prisma.payment.count({
        where: { status: PaymentStatus.cancelled, createdAt: { gte: from, lte: to } },
      }),
      this.prisma.payment.aggregate({
        where: { ...verifiedPaymentWhere, entityType: PaymentEntityType.subscription },
        _sum: { amountEgp: true },
      }),
      this.prisma.payment.aggregate({
        where: { ...verifiedPaymentWhere, entityType: PaymentEntityType.consultation },
        _sum: { amountEgp: true },
      }),
      this.prisma.payment.groupBy({
        by: ['method'],
        where: verifiedPaymentWhere,
        _count: { _all: true },
      }),
      this.prisma.financeEntry.aggregate({
        where: { kind: FinanceKind.earning, at: { gte: from, lte: to } },
        _sum: { amount: true },
      }),
      this.prisma.financeEntry.aggregate({
        where: { kind: FinanceKind.commission, at: { gte: from, lte: to } },
        _sum: { amount: true },
      }),
      this.prisma.settlement.aggregate({
        where: {
          status: { in: [SettlementStatus.pending, SettlementStatus.processing] },
        },
        _count: { _all: true },
        _sum: { totalEgp: true },
      }),
      this.prisma.settlement.aggregate({
        where: {
          status: SettlementStatus.paid,
          createdAt: { gte: from, lte: to },
        },
        _count: { _all: true },
        _sum: { totalEgp: true },
      }),
      this.prisma.settlementIssue.count(),
      this.prisma.$queryRaw<Array<{ day: string; total: string; cnt: bigint }>>`
        SELECT
          TO_CHAR(DATE_TRUNC('day', created_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
          COALESCE(SUM(amount_egp), 0)::text AS total,
          COUNT(*)::bigint AS cnt
        FROM payments
        WHERE status IN ('successful', 'refunded')
          AND verified_at IS NOT NULL
          AND created_at >= ${from}
          AND created_at <= ${to}
        GROUP BY 1
        ORDER BY 1 ASC
      `,
    ]);

    const grossMinor = Math.round(Number(verifiedAgg._sum.amountEgp ?? 0) * 100);
    const refundMinor = Math.round(Number(verifiedAgg._sum.refundedAmountEgp ?? 0) * 100);
    const netMinor = grossMinor - refundMinor;

    const paymentMethodBreakdown: Record<string, number> = {};
    for (const g of methodGroups) {
      paymentMethodBreakdown[g.method] = g._count._all;
    }

    return {
      windowFrom: from.toISOString(),
      windowTo: to.toISOString(),
      currency: 'EGP',
      verifiedPaymentsCount: verifiedAgg._count._all,
      failedPaymentsCount: failedCount,
      cancelledPaymentsCount: cancelledCount,
      grossVerifiedPaymentsEgp: (grossMinor / 100).toFixed(2),
      subscriptionPaymentsEgp: Number(subAgg._sum.amountEgp ?? 0).toFixed(2),
      consultationPaymentsEgp: Number(consultAgg._sum.amountEgp ?? 0).toFixed(2),
      refundsTotalEgp: (refundMinor / 100).toFixed(2),
      netCapturedAfterRefundsEgp: (netMinor / 100).toFixed(2),
      doctorLiabilitiesEgp: Number(earningAgg._sum.amount ?? 0).toFixed(2),
      approvedCommissionsEgp: Number(commissionAgg._sum.amount ?? 0).toFixed(2),
      pendingSettlementsCount: pendingSettlementAgg._count._all,
      pendingSettlementsEgp: Number(pendingSettlementAgg._sum.totalEgp ?? 0).toFixed(2),
      completedSettlementsCount: completedSettlementAgg._count._all,
      completedSettlementsEgp: Number(completedSettlementAgg._sum.totalEgp ?? 0).toFixed(2),
      openFinancialDiscrepanciesCount: discrepanciesCount,
      paymentMethodBreakdown,
      dailyRevenueSeries: dailySeriesRaw.map((r) => ({
        date: r.day,
        verifiedPaymentsEgp: Number(r.total).toFixed(2),
        count: Number(r.cnt),
      })),
      note: 'Includes only provider-verified payments (verified_at IS NOT NULL). Pending payments are excluded. External Paymob/Payout acceptance remains PENDING_CONFIGURATION.',
      generatedAt: now.toISOString(),
    };
  }
}
