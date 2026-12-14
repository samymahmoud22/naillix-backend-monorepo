import { Injectable } from '@nestjs/common';
import type { Plan, PlanBillingInterval, UserRole } from '@prisma/client';
@Injectable()
export class SubscriptionClock {
  now(): Date {
    return new Date();
  }
}
export function periodEnd(start: Date, interval: PlanBillingInterval): Date {
  if (interval === 'one_time') throw new RangeError('A report is not a subscription');
  const end = new Date(start);
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + (interval === 'monthly' ? 1 : 12));
  const last = new Date(end);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  end.setUTCDate(Math.min(start.getUTCDate(), last.getUTCDate()));
  return end;
}
export function planMatches(
  plan: Pick<Plan, 'code' | 'billingInterval' | 'targetRole'>,
  role: UserRole,
): boolean {
  const family = role === 'doctor' ? 'pro' : 'plus';
  return (
    role !== 'admin' &&
    role === plan.targetRole &&
    plan.billingInterval !== 'one_time' &&
    (plan.code === 'naillix_' + family + '_' + plan.billingInterval ||
      plan.code.startsWith('naillix_' + family + '_' + plan.billingInterval + '_'))
  );
}
export const patientBenefits = ['report.full', 'report.pdf'];
export const doctorBenefits = [
  'doctor.discovery',
  'doctor.booking',
  'doctor.consultations',
  'doctor.messaging',
  'doctor.linked_scan',
];
