import { randomUUID } from 'node:crypto';
import type { INestApplicationContext } from '@nestjs/common';
import type { Plan } from '@prisma/client';
import { paymentFixture } from './payment-fixture';
type Fixture = Awaited<ReturnType<typeof paymentFixture>> & { plan: Plan };
export async function subscriptionFixture(
  app: INestApplicationContext,
  interval: 'monthly' | 'yearly' = 'monthly',
): Promise<Fixture> {
  const f = await paymentFixture(app);
  const { db } = f;
  const plan = await db.plan.create({
    data: {
      nameEn: 'Synthetic Plus',
      nameAr: 'Synthetic',
      targetRole: 'patient',
      billingInterval: interval,
      code: 'naillix_plus_' + interval + '_' + randomUUID().slice(0, 8),
      priceEgp: '11.23',
      isPriceConfirmed: true,
    },
  });
  const userId = f.patient.actor.id;
  async function cleanup(): Promise<void> {
    await db.payment.updateMany({
      where: { userId, subscriptionPlanId: plan.id },
      data: { renewsId: null },
    });
    await db.subscription.deleteMany({ where: { userId, planId: plan.id } });
    await f.cleanup();
    await db.plan.delete({ where: { id: plan.id } });
  }
  return { ...f, plan, cleanup };
}
