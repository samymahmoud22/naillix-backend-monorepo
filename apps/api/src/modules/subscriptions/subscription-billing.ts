import type { Payment, Prisma } from '@prisma/client';

import { periodEnd, planMatches } from './subscription-policy';
import { subscriptionEvent } from './subscription-events';

// Called inside the same transaction that captures the payment and issues its receipt.
export async function activatePeriod(
  tx: Prisma.TransactionClient,
  p: Payment,
  now: Date,
): Promise<boolean> {
  if (
    !p.subscriptionPlanId ||
    !p.billingInterval ||
    !p.subscriptionCode ||
    !['pending', 'processing'].includes(p.status) ||
    !p.checkoutExpiresAt ||
    p.checkoutExpiresAt <= now
  )
    return false;

  const user = await tx.user.findUniqueOrThrow({ where: { id: p.userId } });
  if (
    user.status !== 'active' ||
    user.deletedAt ||
    !user.emailVerifiedAt ||
    !planMatches(
      { code: p.subscriptionCode, billingInterval: p.billingInterval, targetRole: user.role },
      user.role,
    )
  )
    return false;
  const plan = await tx.plan.findUniqueOrThrow({ where: { id: p.subscriptionPlanId } });
  if (
    plan.code !== p.subscriptionCode ||
    plan.targetRole !== user.role ||
    plan.billingInterval !== p.billingInterval
  )
    return false;
  const source = p.renewsId
    ? await tx.subscription.findFirst({
        where: { id: p.renewsId, userId: p.userId, planId: plan.id },
      })
    : null;
  if (
    p.renewsId &&
    (!source ||
      source.canceledAt ||
      !['active', 'expired'].includes(source.status) ||
      (await tx.payment.count({ where: { renewsId: p.renewsId, verifiedAt: { not: null } } })))
  )
    return false;
  const start = source && source.currentPeriodEnd > now ? source.currentPeriodEnd : now;
  if (
    await tx.subscription.count({
      where: {
        userId: p.userId,
        status: { in: ['active', 'canceled'] },
        currentPeriodEnd: { gt: start },
      },
    })
  )
    return false;
  await tx.subscription.create({
    data: {
      id: p.entityId,
      paymentId: p.id,
      userId: p.userId,
      planId: plan.id,
      planCode: p.subscriptionCode,
      status: 'active',
      currentPeriodStart: start,
      currentPeriodEnd: periodEnd(start, p.billingInterval),
      paymentMethodId: source?.paymentMethodId,
    },
  });
  await subscriptionEvent(tx, p.entityId, source ? 'renewed' : 'activated', {
    paymentId: p.id,
    planCode: p.subscriptionCode,
  });
  return true;
}
