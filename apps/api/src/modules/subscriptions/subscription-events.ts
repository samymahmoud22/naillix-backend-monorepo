import type { Prisma } from '@prisma/client';
import { financialEvent } from '../payments/financial-audit';
export type SubscriptionEvent =
  | 'activated'
  | 'renewed'
  | 'canceled'
  | 'expired'
  | 'expiring'
  | 'renewal_failed'
  | 'refund_review'
  | 'method_changed'
  | 'checkout_started'
  | 'reconciliation_required';
export async function subscriptionEvent(
  tx: Prisma.TransactionClient,
  id: string,
  event: SubscriptionEvent,
  metadata: Prisma.InputJsonObject = {},
  actorId?: string,
): Promise<void> {
  await tx.auditLog.create({
    data: {
      targetId: id,
      targetType: 'subscription',
      action: 'subscription.' + event,
      metadata,
      actorId,
    },
  });
}
export async function reviewPeriod(
  tx: Prisma.TransactionClient,
  paymentId: string,
  reason: string,
): Promise<void> {
  await financialEvent(
    tx,
    'payment.reconciliation_required',
    paymentId,
    { reason },
    undefined,
    reason,
  );
}
