import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { currentSubscriptionPeriod } from '../../common/policies/subscription-period';
import { SubscriptionClock, patientBenefits, doctorBenefits } from './subscription-policy';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';

export const freeBenefits = ['doctor.browse', 'appointment.request', 'scan.preview'];
export type Tier = 'plus' | 'pro';
@Injectable()
export class EntitlementService {
  constructor(
    private db: PrismaService,
    private clock: SubscriptionClock,
    private cfg: ConfigService,
  ) {}
  static where(tier: Tier, now: Date): Prisma.SubscriptionWhereInput {
    const doctor = tier === 'pro';
    const role = doctor ? 'doctor' : 'patient';
    return {
      ...currentSubscriptionPeriod(now),
      planCode: { startsWith: 'naillix\\_' + tier + '\\_' },
      plan: { targetRole: role, billingInterval: { in: ['monthly', 'yearly'] } },
      user: {
        role,
        status: 'active',
        deletedAt: null,
        emailVerifiedAt: { not: null },
        ...(doctor ? { doctorProfile: { verificationStatus: 'verified' } } : {}),
      },
      OR: [
        { paymentId: null },
        {
          payment: {
            entityType: 'subscription',
            status: { in: ['successful', 'refunded'] },
            verifiedAt: { not: null },
            providerTxnId: { not: null },
          },
        },
      ],
    };
  }
  // Correlated form for chat's single-statement participant and consultation check.
  static proSql(doctor: Prisma.Sql): Prisma.Sql {
    return Prisma.sql`EXISTS(SELECT 1 FROM subscriptions s JOIN plans sp ON sp.id=s.plan_id
 WHERE s.user_id=${doctor} AND starts_with(s.plan_code,'naillix_pro_') AND sp.target_role='doctor'
 AND sp.billing_interval IN ('monthly','yearly') AND s.status IN ('active','canceled') AND s.current_period_start<=now() AND s.current_period_end>now()
 AND (s.payment_id IS NULL OR EXISTS(SELECT 1 FROM payments proof WHERE proof.id=s.payment_id AND proof.entity_type='subscription'
 AND proof.status IN ('successful','refunded') AND proof.verified_at IS NOT NULL AND proof.provider_txn_id IS NOT NULL)))`;
  }
  async has(id: string, tier: Tier, tx: Prisma.TransactionClient = this.db): Promise<boolean> {
    return Boolean(
      await tx.subscription.findFirst({
        where: { userId: id, ...EntitlementService.where(tier, this.clock.now()) },
        select: { id: true },
      }),
    );
  }
  async report(id: string, unlocked: boolean): Promise<boolean> {
    return (
      unlocked ||
      (this.cfg.get<boolean>('PLUS_REPORT_ACCESS') === true && (await this.has(id, 'plus')))
    );
  }
  async features(actor: AuthenticatedUser): Promise<string[]> {
    if (actor.role === 'doctor') return (await this.has(actor.id, 'pro')) ? doctorBenefits : [];
    if (actor.role !== 'patient') return [];
    return [...freeBenefits, ...((await this.report(actor.id, false)) ? patientBenefits : [])];
  }
}
