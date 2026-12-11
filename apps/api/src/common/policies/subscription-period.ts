import { Prisma } from '@prisma/client';
export function currentSubscriptionPeriod(now: Date): Prisma.SubscriptionWhereInput {
  return {
    status: { in: ['active', 'canceled'] },
    currentPeriodStart: { lte: now },
    currentPeriodEnd: { gt: now },
  };
}
