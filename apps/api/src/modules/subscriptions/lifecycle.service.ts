import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { lockOwner } from '../payments/financial-audit';
import { SubscriptionClock } from './subscription-policy';
import { subscriptionEvent } from './subscription-events';
import { EntitlementService } from './entitlement.service';
import type { PageDto, PeriodView, MembershipView, CancelDto } from './subscription.dto';
const include = {
  payment: {
    select: {
      amountEgp: true,
      referenceCode: true,
      billingInterval: true,
      refundedAmountEgp: true,
      invoice: { select: { id: true } },
    },
  },
} as const;
type Row = Prisma.SubscriptionGetPayload<{ include: typeof include }>;
function view(s: Row, now: Date): PeriodView {
  const {
    id,
    planCode,
    currentPeriodStart,
    currentPeriodEnd,
    canceledAt,
    cancellationReason,
    paymentMethodId,
    payment,
  } = s;
  return {
    id,
    planCode,
    currentPeriodStart,
    currentPeriodEnd,
    canceledAt,
    cancellationReason,
    paymentMethodId,
    status: currentPeriodEnd <= now ? 'expired' : s.status,
    priceEgp: payment?.amountEgp.toFixed(2) ?? null,
    currency: payment ? 'EGP' : null,
    billingInterval: payment?.billingInterval ?? null,
    reference: payment?.referenceCode ?? null,
    receiptId: payment?.invoice?.id ?? null,
    refundedEgp: payment?.refundedAmountEgp.toFixed(2) ?? null,
  };
}
@Injectable()
export class LifecycleService {
  constructor(
    private db: PrismaService,
    private clock: SubscriptionClock,
    private rights: EntitlementService,
  ) {}
  async history(userId: string, q: PageDto): Promise<PeriodView[]> {
    const rows = await this.db.subscription.findMany({
      where: { userId },
      include,
      orderBy: [{ currentPeriodStart: 'desc' }, { id: 'desc' }],
      take: q.limit,
      skip: (q.page - 1) * q.limit,
    });
    return rows.map((s) => view(s, this.clock.now()));
  }
  async current(a: AuthenticatedUser): Promise<MembershipView> {
    const now = this.clock.now(),
      userId = a.id;
    const [rows, pending, features] = await Promise.all([
      this.db.subscription.findMany({
        where: { userId, status: { in: ['active', 'canceled', 'expired'] } },
        orderBy: { currentPeriodStart: 'desc' },
        include,
        take: 3,
      }),
      this.db.payment.findFirst({
        where: {
          userId,
          subscriptionPlanId: { not: null },
          status: { in: ['pending', 'processing'] },
          checkoutExpiresAt: { gt: now },
        },
      }),
      this.rights.features(a),
    ]);
    const current = rows.find(
      (s) => s.currentPeriodStart <= now && s.currentPeriodEnd > now && s.status !== 'expired',
    );
    const upcoming = rows.find((s) => s.currentPeriodStart > now && s.status !== 'expired');
    const candidate = current ?? rows[0];
    const renewable =
      candidate &&
      !candidate.canceledAt &&
      !upcoming &&
      !pending &&
      (await this.db.plan.count({
        where: { id: candidate.planId, isActive: true, isPriceConfirmed: true, currency: 'EGP' },
      }));
    return {
      current: current ? view(current, now) : null,
      upcoming: upcoming ? view(upcoming, now) : null,
      pendingReference: pending?.referenceCode ?? null,
      renewableId: renewable ? candidate.id : null,
      features,
    };
  }
  async cancel(userId: string, i: CancelDto): Promise<PeriodView> {
    return this.db.$transaction(async (tx) => {
      await lockOwner(tx, userId);
      const s = await tx.subscription.findFirst({
        where: { id: i.subscriptionId, userId },
        include,
      });
      if (!s) throw new NotFoundException();
      const now = this.clock.now();
      if (s.canceledAt) return view(s, now);
      if (s.status !== 'active' || s.currentPeriodEnd <= now)
        throw new ConflictException('Period ended');
      const change = await tx.subscription.updateMany({
        where: { id: s.id, status: 'active' },
        data: { status: 'canceled', canceledAt: now, cancellationReason: i.reason },
      });
      if (!change.count) throw new ConflictException();
      await subscriptionEvent(tx, s.id, 'canceled', {}, userId);
      return view(await tx.subscription.findUniqueOrThrow({ where: { id: s.id }, include }), now);
    });
  }
  async method(userId: string, paymentMethodId: string): Promise<PeriodView> {
    return this.db.$transaction(async (tx) => {
      await lockOwner(tx, userId);
      const now = this.clock.now();
      const s = await tx.subscription.findFirst({
        where: {
          userId,
          status: 'active',
          currentPeriodStart: { lte: now },
          currentPeriodEnd: { gt: now },
        },
      });
      if (
        !s ||
        !(await tx.paymentMethodRecord.count({
          where: { userId, id: paymentMethodId, provider: 'paymob' },
        }))
      )
        throw new NotFoundException();
      if (s.paymentMethodId !== paymentMethodId)
        await subscriptionEvent(tx, s.id, 'method_changed', {}, userId);
      return view(
        await tx.subscription.update({ where: { id: s.id }, data: { paymentMethodId }, include }),
        now,
      );
    });
  }
}
