import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Temporal } from '@js-temporal/polyfill';
import { Prisma, type Settlement, type FinanceKind } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { money } from './commission-policy';
import { event, net, sum } from './financial-ledger';
import { cycle } from './settlement-policy';
import type {
  Summary,
  Overview,
  History,
  EntryQuery,
  EntryView,
  SettlementView,
  AdminQuery,
  AuditView,
  IssueView,
} from './settlement.dto';
function range(q: Overview, zone = 'UTC'): Prisma.DateTimeFilter {
  if (q.period && (q.from || q.to)) throw new BadRequestException('Select one window');
  if (q.period) {
    const d = Temporal.Now.plainDateISO(zone);
    const first =
      q.period === 'year'
        ? d.with({ month: 1, day: 1 })
        : q.period === 'month'
          ? d.with({ day: 1 })
          : d.subtract({ days: d.dayOfWeek - 1 });
    const end = first.add(
      q.period === 'year' ? { years: 1 } : q.period === 'month' ? { months: 1 } : { weeks: 1 },
    );
    return {
      gte: new Date(first.toZonedDateTime(zone).epochMilliseconds),
      lt: new Date(end.toZonedDateTime(zone).epochMilliseconds),
    };
  }
  const gte = q.from ? new Date(q.from) : undefined,
    lt = q.to ? new Date(q.to) : undefined;
  if (gte && lt && gte >= lt) throw new BadRequestException('Invalid window');
  return { gte, lt };
}
const page = (q: History): { take: number; skip: number } => ({
  take: q.limit,
  skip: (q.page - 1) * q.limit,
});
function view(s: Settlement): SettlementView {
  const { id, status, doctorId, periodStart, periodEnd, scheduledPayoutDate, paidAt, bankLast4 } =
    s;
  return {
    id,
    status,
    doctorId,
    periodStart,
    periodEnd,
    scheduledPayoutDate,
    paidAt,
    bankLast4,
    gross: s.gross?.toFixed(2) ?? null,
    commission: s.commission?.toFixed(2) ?? null,
    total: s.totalEgp.toFixed(2),
    currency: 'EGP',
    count: s.consultationsCount,
  };
}
@Injectable()
export class DoctorEarnings {
  constructor(
    private db: PrismaService,
    private cfg: ConfigService,
  ) {}
  async summary(doctorId: string | undefined, q: Overview): Promise<Summary> {
    const zone = this.cfg.getOrThrow<string>('SETTLEMENT_TIMEZONE'),
      time = this.cfg.get<string>('SETTLEMENT_CUTOFF');
    const at = range(q, zone);
    return this.db.$transaction(
      async (tx) => {
        const rows = await tx.financeEntry.findMany({ where: { doctorId, at } });
        const total = (kind: FinanceKind): Prisma.Decimal =>
          sum(rows.filter((e) => e.kind === kind).map((e) => e.amount));
        const earned = rows.filter((e) => e.kind === 'earning');
        const grossByType = (type: string): string =>
          sum(earned.filter((e) => e.visitType === type).map((e) => e.amount)).toFixed(2);
        const ids = earned.map((e) => e.paymentId);
        const payments = await tx.payment.findMany({
          where: { id: { in: ids } },
          select: {
            id: true,
            status: true,
            reviewReason: true,
            refundedAmountEgp: true,
            verifiedAt: true,
            refunds: { where: { status: { in: ['pending', 'review'] } }, select: { id: true } },
          },
        });
        const states = await tx.financeEntry.findMany({
          where: {
            paymentId: { in: ids },
            kind: { in: ['allocation', 'payout', 'correction', 'refund', 'commission'] },
          },
        });
        const byId = new Map(payments.map((p) => [p.id, p]));
        const indexed = new Map<string, typeof states>();
        for (const state of states) {
          const group = indexed.get(state.paymentId) ?? [];
          group.push(state);
          indexed.set(state.paymentId, group);
        }
        let pending = money(0),
          available = money(0),
          allocated = money(0),
          paid = money(0),
          review = money(0);
        for (const e of earned) {
          const p = byId.get(e.paymentId),
            facts = indexed.get(e.paymentId) ?? [];
          const due = net(e);
          if (facts.some((f) => f.kind === 'payout'))
            paid = paid.plus(sum(facts.filter((f) => f.kind === 'payout').map((f) => f.amount)));
          else if (facts.some((f) => f.kind === 'allocation'))
            allocated = allocated.plus(
              sum(facts.filter((f) => f.kind === 'allocation').map((f) => f.amount)),
            );
          else if (
            !p?.verifiedAt ||
            p.status !== 'successful' ||
            p.reviewReason ||
            p.refunds.length ||
            !p.refundedAmountEgp.eq(0) ||
            facts.some((f) => ['correction', 'refund'].includes(f.kind))
          )
            review = review.plus(e.amount);
          else if (!due) pending = pending.plus(e.amount);
          else if (facts.some((f) => f.kind === 'commission' && f.amount.plus(e.amount).eq(due)))
            available = available.plus(due);
          else review = review.plus(e.amount);
        }
        return {
          currency: 'EGP',
          captured: total('capture').toFixed(2),
          gross: total('earning').toFixed(2),
          clinic: grossByType('clinic'),
          video: grossByType('video'),
          commission: earned.some((e) => !e.policy) ? null : total('commission').abs().toFixed(2),
          pendingGross: pending.toFixed(2),
          available: available.toFixed(2),
          allocated: allocated.toFixed(2),
          paid: paid.toFixed(2),
          refunded: total('refund').abs().toFixed(2),
          corrections: total('correction').toFixed(2),
          reviewGross: review.toFixed(2),
          commissionStatus:
            earned.some((e) => !e.policy) || !this.cfg.get('APPROVED_COMMISSION')
              ? 'PENDING_BUSINESS_APPROVAL'
              : 'CONFIGURED',
          nextPreparation: time ? cycle(new Date(), zone, time).next : null,
          payoutStatus: 'PENDING_PROVIDER_CONFIGURATION',
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
  async history(doctorId: string, q: EntryQuery): Promise<EntryView[]> {
    const rows = await this.db.financeEntry.findMany({
      where: { doctorId, kind: q.kind, at: range(q) },
      orderBy: [{ at: 'desc' }, { id: 'desc' }],
      ...page(q),
    });
    return rows.map(
      ({
        id,
        reference,
        kind,
        visitType,
        amount,
        currency,
        at,
        settlementId,
        policy,
        rateBps,
      }) => ({
        id,
        reference,
        kind,
        visitType,
        amount: amount.toFixed(2),
        currency,
        at,
        settlementId,
        policy,
        rateBps,
      }),
    );
  }
}
@Injectable()
export class FinancialReporting {
  constructor(private db: PrismaService) {}
  async list(q: AdminQuery, owner?: string): Promise<SettlementView[]> {
    const rows = await this.db.settlement.findMany({
      where: { doctorId: owner ?? q.doctorId, status: q.status, createdAt: range(q) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...page(q),
    });
    return rows.map(view);
  }
  async detail(id: string, doctorId?: string): Promise<SettlementView> {
    const s = await this.db.settlement.findFirst({
      where: { id, doctorId },
      include: { items: { include: { earning: true } } },
    });
    if (!s) throw new NotFoundException();
    return {
      ...view(s),
      items: s.items.map((i) => ({
        consultationId: i.consultationId,
        amount: i.amountEgp.toFixed(2),
        gross: i.earning?.amount.toFixed(2) ?? null,
        rateBps: i.earning?.rateBps ?? null,
        reference: i.earning?.reference ?? null,
      })),
    };
  }
  issues(q: History): Promise<IssueView[]> {
    return this.db.settlementIssue.findMany({
      where: { createdAt: range(q) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...page(q),
    });
  }
  audit(q: History): Promise<AuditView[]> {
    return this.db.auditLog.findMany({
      where: { targetType: 'settlement', createdAt: range(q) },
      select: { id: true, action: true, actorId: true, targetId: true, createdAt: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...page(q),
    });
  }
  async csv(actorId: string, q: AdminQuery): Promise<string> {
    const rows = await this.list(q);
    await event(this.db, actorId, 'exported', actorId, { count: rows.length });
    return [
      'id,doctorId,scheduledDate,status,netEGP',
      ...rows.map((s) =>
        [
          s.id,
          s.doctorId,
          s.scheduledPayoutDate.toISOString().slice(0, 10),
          s.status,
          s.total,
        ].join(','),
      ),
    ].join('\r\n');
  }
}
