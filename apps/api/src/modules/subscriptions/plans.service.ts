import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type Plan } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  AuthorizationPolicyService,
  PermissionAction,
} from '../../common/policies/authorization-policy.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { minor } from '../payments/payment-policy';
import { freeBenefits } from './entitlement.service';
import { patientBenefits, doctorBenefits, planMatches } from './subscription-policy';
import type { PlanFilter, PlanUpdate, PlanView } from './subscription.dto';
@Injectable()
export class PlansService {
  constructor(
    private db: PrismaService,
    private auth: AuthorizationPolicyService,
    private config: ConfigService,
  ) {}
  private view(p: Plan): PlanView {
    const {
      code,
      nameEn,
      nameAr,
      targetRole,
      billingInterval,
      currency,
      isActive,
      isPriceConfirmed,
    } = p;
    const reports = this.config.get<boolean>('PLUS_REPORT_ACCESS') === true;
    return {
      code,
      description:
        targetRole === 'doctor'
          ? 'Practice access requires an active, verified doctor account and an eligible paid period.'
          : reports
            ? 'Includes full reports and PDF downloads for your eligible scans.'
            : 'Patient subscription. Full report access through Plus is currently disabled.',
      nameEn,
      nameAr,
      targetRole,
      billingInterval,
      currency,
      isActive,
      isPriceConfirmed,
      priceEgp: p.priceEgp.toFixed(2),
      features: targetRole === 'doctor' ? doctorBenefits : reports ? patientBenefits : [],
    };
  }
  async list(q: PlanFilter, admin?: AuthenticatedUser): Promise<PlanView[]> {
    if (admin) this.auth.assertPermission(admin, PermissionAction.ADMIN_MANAGE_PLATFORM);
    const plans = await this.db.plan.findMany({
      where: {
        targetRole: q.role,
        isActive: admin ? undefined : true,
        billingInterval: { in: ['monthly', 'yearly'] },
      },
      orderBy: { code: 'asc' },
    });
    const visible = plans.filter((p) => planMatches(p, p.targetRole)).map((p) => this.view(p));
    if (!admin && q.role !== 'doctor')
      visible.unshift({
        code: 'naillix_free',
        description: 'Browse doctors, request appointments and preview your own scans.',
        nameEn: 'Naillix Free',
        nameAr: 'نايليكس المجاني',
        targetRole: 'patient',
        billingInterval: 'none',
        currency: 'EGP',
        isActive: true,
        isPriceConfirmed: false,
        priceEgp: '0.00',
        features: freeBenefits,
      });
    return visible;
  }
  async get(code: string): Promise<PlanView> {
    const plan = (await this.list({})).find((p) => p.code === code);
    if (!plan) throw new NotFoundException();
    return plan;
  }
  async update(actor: AuthenticatedUser, code: string, input: PlanUpdate): Promise<PlanView> {
    this.auth.assertPermission(actor, PermissionAction.ADMIN_MANAGE_PLATFORM);
    if (input.priceEgp === undefined && input.isActive === undefined)
      throw new BadRequestException();
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM plans WHERE code=${code} FOR UPDATE`;
      const p = await tx.plan.findUnique({ where: { code } });
      if (!p || !planMatches(p, p.targetRole)) throw new NotFoundException();
      const price = input.priceEgp === undefined ? undefined : new Prisma.Decimal(input.priceEgp);
      if (price) minor(price);
      const next = await tx.plan.update({
        where: { code },
        data: {
          isActive: input.isActive,
          ...(price ? { priceEgp: price, isPriceConfirmed: false } : {}),
        },
      });
      await tx.auditLog.create({
        data: {
          action: 'plan.updated',
          actorId: actor.id,
          actorRole: actor.role,
          targetType: 'plan',
          targetId: p.id,
          metadata: {
            before: p.priceEgp.toString(),
            after: next.priceEgp.toString(),
            wasActive: p.isActive,
            isActive: next.isActive,
            wasConfirmed: p.isPriceConfirmed,
            isConfirmed: next.isPriceConfirmed,
          },
        },
      });
      return this.view(next);
    });
  }
}
