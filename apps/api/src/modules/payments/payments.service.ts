import type { Payment, AuditLog } from '@prisma/client';
export type ReviewEvent = Pick<AuditLog, 'id' | 'targetId' | 'action' | 'metadata' | 'createdAt'>;
import {
  Injectable,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { RedisService } from '../../common/redis/redis.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PaymentProviderPort } from './payment-provider';
import { financialEvent, lockOwner } from './financial-audit';
import { minor } from './payment-policy';
import type { CheckoutResponse, AdminPaymentView } from './payment-responses';
import { publicPayment, type CheckoutInput, type HistoryInput } from './payment.dto';
@Injectable()
export class PaymentsService {
  constructor(
    private db: PrismaService,
    private redis: RedisService,
    private provider: PaymentProviderPort,
  ) {}
  async checkout(actor: AuthenticatedUser, input: CheckoutInput): Promise<CheckoutResponse> {
    const plan = await this.db.$transaction(async (tx) => {
      await lockOwner(tx, actor.id);
      await tx.$queryRaw`SELECT id FROM consultations WHERE id=${input.consultationId}::uuid AND patient_id=${actor.id}::uuid FOR UPDATE`;
      const visit = await tx.consultation.findFirst({
        where: { id: input.consultationId, patientId: actor.id },
      });
      if (!visit) throw new NotFoundException();
      const previous = await tx.payment.findUnique({
        where: { userId_checkoutKey: { userId: actor.id, checkoutKey: input.requestKey } },
      });
      const seconds = Math.floor(
        (Math.min(visit.holdExpiresAt?.getTime() ?? 0, visit.scheduledAt.getTime()) - Date.now()) /
          1000,
      );
      if (previous) {
        if (
          previous.entityType !== 'consultation' ||
          previous.entityId !== visit.id ||
          previous.method !== input.method
        )
          throw new ConflictException('Conflicting checkout request');
        return {
          existing: true,
          p: previous,
          seconds: visit.status === 'pending_payment' ? seconds : 0,
        };
      }
      if (seconds < 1 || visit.status !== 'pending_payment' || visit.type === 'chat')
        throw new ConflictException('Reservation is unavailable');
      if (
        await tx.payment.count({
          where: {
            entityType: 'consultation',
            entityId: visit.id,
            OR: [{ checkoutKey: { not: null } }, { status: 'successful' }],
          },
        })
      )
        throw new ConflictException('Payment already exists for reservation');
      minor(visit.feeEgp);
      const integrationId = this.provider.integration(input.method);
      const { phone } = await tx.user.findUniqueOrThrow({
        where: { id: actor.id },
        select: { phone: true },
      });
      if (!phone || !/^\+?[0-9]{8,15}$/.test(phone))
        throw new ConflictException('A billing phone number is required on the profile');
      const p = await tx.payment.create({
        data: {
          referenceCode: randomUUID(),
          userId: actor.id,
          entityType: 'consultation',
          entityId: visit.id,
          amountEgp: visit.feeEgp,
          method: input.method,
          status: 'pending',
          checkoutKey: input.requestKey,
          integrationId,
        },
      });
      await financialEvent(tx, 'payment.initiated', p.id, {}, actor.id);
      return { existing: false, p, seconds, phone };
    });
    return this.openCheckout(actor, plan);
  }
  async openCheckout(
    actor: AuthenticatedUser,
    plan: { p: Payment; seconds: number; existing: boolean; phone?: string | null },
  ): Promise<CheckoutResponse> {
    const { p, seconds } = plan;
    if (p.userId !== actor.id) throw new NotFoundException();
    const key = 'pay:checkout:' + p.id;
    if (plan.existing)
      return {
        reference: p.referenceCode,
        status: p.status,
        checkoutUrl:
          seconds > 0 && p.status === 'pending' && !p.reviewReason
            ? await this.redis.get(key)
            : null,
      };
    try {
      const result = await this.provider.create({
        ref: p.referenceCode,
        amount: minor(p.amountEgp),
        integration: p.integrationId!,
        seconds,
        email: actor.email,
        name: actor.fullName,
        phone: plan.phone!,
      });
      await this.db.$transaction(async (tx) => {
        const changed = await tx.payment.updateMany({
          where: { id: p.id, OR: [{ paymobOrderId: null }, { paymobOrderId: result.order }] },
          data: { paymobOrderId: result.order },
        });
        if (!changed.count) throw new ConflictException();
        await financialEvent(tx, 'payment.intention_created', p.id);
      });
      const current = await this.db.payment.findUniqueOrThrow({ where: { id: p.id } });
      let deadline = current.checkoutExpiresAt?.getTime() ?? 0;
      if (p.entityType === 'consultation') {
        const visit = await this.db.consultation.findUniqueOrThrow({ where: { id: p.entityId } });
        deadline =
          visit.status === 'pending_payment'
            ? Math.min(visit.holdExpiresAt?.getTime() ?? 0, visit.scheduledAt.getTime())
            : 0;
      }
      const remaining = Math.min(seconds, Math.floor((deadline - Date.now()) / 1000));
      const available = remaining > 0 && current.status === 'pending' && !current.reviewReason;
      if (available) await this.redis.setWithTtl(key, result.url, remaining);
      return {
        reference: p.referenceCode,
        status: current.status,
        checkoutUrl: available ? result.url : null,
      };
    } catch {
      await this.db.$transaction(async (tx) => {
        await tx.payment.updateMany({
          where: { id: p.id, status: 'pending' },
          data: { reviewReason: 'intention_unknown' },
        });
        await financialEvent(tx, 'payment.reconciliation_required', p.id, {
          reason: 'intention_unknown',
        });
      });
      throw new ServiceUnavailableException(
        'Checkout unavailable. Check payment history before retrying.',
      );
    }
  }
  async list(userId: string | undefined, q: HistoryInput): Promise<AdminPaymentView[]> {
    const rows = await this.db.payment.findMany({
      where: { userId, status: q.status },
      select: { ...publicPayment, ...(!userId ? { reviewReason: true } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (q.page - 1) * q.limit,
      take: q.limit,
    });
    return rows.map((row) => ({
      ...row,
      amountEgp: row.amountEgp.toString(),
      refundedAmountEgp: row.refundedAmountEgp.toString(),
      currency: 'EGP',
    }));
  }
  reviews(q: HistoryInput): Promise<ReviewEvent[]> {
    return this.db.auditLog.findMany({
      where: {
        targetType: 'payment',
        action: { in: ['payment.reconciliation_required', 'payment.unmatched_transaction'] },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (q.page - 1) * q.limit,
      take: q.limit,
      select: { id: true, targetId: true, action: true, metadata: true, createdAt: true },
    });
  }
  async detail(referenceCode: string, userId?: string): Promise<AdminPaymentView> {
    const row = await this.db.payment.findFirst({
      where: { referenceCode, userId },
      select: {
        ...publicPayment,
        ...(!userId ? { reviewReason: true, paymobOrderId: true, providerTxnId: true } : {}),
      },
    });
    if (!row) throw new NotFoundException();
    return {
      ...row,
      amountEgp: row.amountEgp.toString(),
      refundedAmountEgp: row.refundedAmountEgp.toString(),
      currency: 'EGP',
    };
  }
}
