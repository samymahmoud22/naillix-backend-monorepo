import type { RefundView } from './payment-responses';
import {
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../common/prisma/prisma.service';
import { PaymentReconciliationService } from './payment-reconciliation.service';
import { PaymentProviderPort } from './payment-provider';
import { financialEvent, lockOwner, lockPayment, requireFinancialAdmin } from './financial-audit';
import type { RefundInput } from './payment.dto';
import { minor } from './payment-policy';
@Injectable()
export class RefundService {
  constructor(
    private db: PrismaService,
    private provider: PaymentProviderPort,
    private inquiry: PaymentReconciliationService,
    private cfg: ConfigService,
  ) {}
  async request(actorId: string, ref: string, i: RefundInput): Promise<RefundView> {
    if (this.cfg.get('PAYMOB_MODE') !== 'sandbox')
      throw new ServiceUnavailableException('Sandbox refund workflow unavailable');
    const plan = await this.db.$transaction(async (tx) => {
      await lockOwner(tx, actorId);
      await requireFinancialAdmin(tx, actorId);
      const item = await tx.payment.findUnique({ where: { referenceCode: ref } });
      if (!item) throw new NotFoundException();
      await lockPayment(tx, item.id);
      const p = await tx.payment.findUniqueOrThrow({ where: { id: item.id } });
      const prior = await tx.paymentRefund.findUnique({
        where: { actorId_requestKey: { actorId, requestKey: i.requestKey } },
      });
      if (prior) {
        if (prior.paymentId !== p.id || prior.amountMinor !== i.amountMinor)
          throw new ConflictException('Conflicting refund request');
        return { id: prior.id, txn: null };
      }
      const baselineMinor = p.refundedAmountEgp.mul(100).toNumber();
      if (
        p.method === 'aman' ||
        p.method === 'masary' ||
        !p.checkoutKey ||
        !p.providerTxnId ||
        p.status !== 'successful' ||
        i.amountMinor > minor(p.amountEgp) - baselineMinor ||
        (await tx.paymentRefund.count({
          where: { paymentId: p.id, status: { in: ['pending', 'review'] } },
        }))
      )
        throw new ConflictException('Refund unavailable');
      const r = await tx.paymentRefund.create({
        data: {
          actorId,
          paymentId: p.id,
          requestKey: i.requestKey,
          amountMinor: i.amountMinor,
          baselineMinor,
        },
      });
      await financialEvent(
        tx,
        'payment.refund_requested',
        p.id,
        { refundId: r.id, amountMinor: i.amountMinor },
        actorId,
      );
      return { id: r.id, txn: p.providerTxnId };
    });
    if (plan.txn) {
      try {
        const providerRefundTxnId = await this.provider.refund(plan.txn, i.amountMinor);
        await this.db.$transaction(async (tx) => {
          const r = await tx.paymentRefund.findUniqueOrThrow({ where: { id: plan.id } });
          await lockPayment(tx, r.paymentId);
          await financialEvent(
            tx,
            'payment.refund_submitted',
            r.paymentId,
            { refundId: r.id, providerRefundTxnId },
            actorId,
          );
        });
        await this.inquiry.reconcile(ref, actorId);
      } catch {
        await this.db.$transaction(async (tx) => {
          const r = await tx.paymentRefund.findUniqueOrThrow({ where: { id: plan.id } });
          await lockPayment(tx, r.paymentId);
          const updated = await tx.paymentRefund.updateMany({
            where: { id: plan.id, status: 'pending' },
            data: { status: 'review' },
          });
          if (updated.count) {
            await tx.payment.updateMany({
              where: { id: r.paymentId, reviewReason: null },
              data: { reviewReason: 'refund_uncertain' },
            });
            await financialEvent(
              tx,
              'payment.reconciliation_required',
              r.paymentId,
              { reason: 'refund_uncertain', refundId: r.id },
              actorId,
            );
          }
        });
      }
    }
    return this.db.paymentRefund.findUniqueOrThrow({
      where: { id: plan.id },
      select: { id: true, status: true, amountMinor: true, createdAt: true },
    });
  }
}
