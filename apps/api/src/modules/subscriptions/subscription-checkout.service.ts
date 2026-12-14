import {
  Injectable,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { financialEvent, lockOwner } from '../payments/financial-audit';
import { minor } from '../payments/payment-policy';
import { PaymentsService } from '../payments/payments.service';
import { PaymentProviderPort } from '../payments/payment-provider';
import type { CheckoutResponse } from '../payments/payment-responses';
import type { PurchaseDto, RenewDto } from './subscription.dto';
import { SubscriptionClock, planMatches } from './subscription-policy';
import { subscriptionEvent } from './subscription-events';
@Injectable()
export class SubscriptionCheckoutService {
  constructor(
    private db: PrismaService,
    private clock: SubscriptionClock,
    private payments: PaymentsService,
    private provider: PaymentProviderPort,
    private config: ConfigService,
  ) {}
  async checkout(
    actor: AuthenticatedUser,
    input: PurchaseDto | RenewDto,
  ): Promise<CheckoutResponse> {
    const userId = actor.id;
    const order = await this.db.$transaction(async (tx) => {
      await lockOwner(tx, userId);
      const now = this.clock.now();
      const renewsId = 'subscriptionId' in input ? input.subscriptionId : null;
      const existing = await tx.payment.findUnique({
        where: { userId_checkoutKey: { userId, checkoutKey: input.requestKey } },
      });
      if (existing) {
        if (
          existing.entityType !== 'subscription' ||
          existing.renewsId !== renewsId ||
          existing.method !== input.method ||
          ('planCode' in input && existing.subscriptionCode !== input.planCode)
        )
          throw new ConflictException('Conflicting checkout key');
        return {
          existing: true,
          p: existing,
          seconds: Math.floor(
            ((existing.checkoutExpiresAt?.getTime() ?? 0) - now.getTime()) / 1000,
          ),
        };
      }
      const source = renewsId
        ? await tx.subscription.findFirst({ where: { id: renewsId, userId } })
        : null;
      if (renewsId && !source) throw new NotFoundException();
      if (
        source &&
        (source.canceledAt ||
          source.currentPeriodStart > now ||
          !['active', 'expired'].includes(source.status) ||
          (await tx.payment.count({ where: { renewsId, verifiedAt: { not: null } } })))
      )
        throw new ConflictException('Renewal unavailable');
      if (source) {
        const latest = await tx.subscription.findFirst({
          where: { userId },
          orderBy: [{ currentPeriodEnd: 'desc' }, { id: 'desc' }],
          select: { id: true },
        });
        if (latest?.id !== source.id) throw new ConflictException('Renew the latest period');
      }
      const code = 'planCode' in input ? input.planCode : source!.planCode;
      await tx.$queryRaw`SELECT id FROM plans WHERE code=${code} FOR SHARE`;
      const plan = await tx.plan.findUnique({ where: { code } });
      if (!plan) throw new NotFoundException();
      if (!planMatches(plan, actor.role)) throw new ForbiddenException('Ineligible plan');
      if (
        !plan.isActive ||
        !plan.isPriceConfirmed ||
        plan.currency !== 'EGP' ||
        (source && source.planId !== plan.id)
      )
        throw new ConflictException('Plan unavailable for purchase');
      minor(plan.priceEgp);
      const owner = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      if (
        owner.role !== actor.role ||
        owner.status !== 'active' ||
        owner.deletedAt ||
        !owner.emailVerifiedAt
      )
        throw new ForbiddenException();
      if (!owner.phone || !/^\+?[0-9]{8,15}$/.test(owner.phone))
        throw new ConflictException('A billing phone is required');
      if (
        await tx.subscription.count({
          where: {
            userId,
            status: { in: ['active', 'canceled'] },
            currentPeriodEnd: { gt: now },
            ...(source ? { id: { not: source.id } } : {}),
          },
        })
      )
        throw new ConflictException('Overlapping subscription');
      const open = await tx.payment.findFirst({
        where: {
          userId,
          subscriptionPlanId: { not: null },
          status: { in: ['pending', 'processing'] },
        },
      });
      if (open) {
        if (!open.checkoutExpiresAt || open.checkoutExpiresAt > now)
          throw new ConflictException('Checkout already pending');
        await tx.payment.update({
          where: { id: open.id },
          data: { status: 'cancelled', reviewReason: 'checkout_expired' },
        });
        await financialEvent(tx, 'payment.checkout_expired', open.id);
      }
      const seconds = this.config.getOrThrow<number>('SUBSCRIPTION_CHECKOUT_SECONDS');
      const p = await tx.payment.create({
        data: {
          entityType: 'subscription',
          entityId: randomUUID(),
          userId,
          referenceCode: randomUUID(),
          amountEgp: plan.priceEgp,
          method: input.method,
          checkoutKey: input.requestKey,
          integrationId: this.provider.integration(input.method),
          status: 'pending',
          subscriptionPlanId: plan.id,
          subscriptionCode: code,
          billingInterval: plan.billingInterval,
          renewsId,
          checkoutExpiresAt: new Date(now.getTime() + seconds * 1000),
        },
      });
      await financialEvent(tx, 'payment.initiated', p.id, {}, userId);
      await subscriptionEvent(
        tx,
        p.entityId,
        'checkout_started',
        { paymentId: p.id, planCode: code, renewsId },
        userId,
      );
      return { existing: false, p, seconds, phone: owner.phone };
    });
    return this.payments.openCheckout(actor, order);
  }
}
