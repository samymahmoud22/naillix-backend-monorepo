import { FinancialLedger } from '../settlements/financial-ledger';
import { activatePeriod } from '../subscriptions/subscription-billing';
import { SubscriptionClock } from '../subscriptions/subscription-policy';
import { subscriptionEvent } from '../subscriptions/subscription-events';
import { lockOwner } from './financial-audit';
import {
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, type Payment } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { recordBookingEvent } from '../appointments/booking-events';
import { financialEvent, lockPayment, requireFinancialAdmin } from './financial-audit';
import { minor, type Transaction } from './payment-policy';
import { WebhookVerificationService } from './webhook-verification.service';
import { PaymentProviderPort } from './payment-provider';
@Injectable()
export class PaymentReconciliationService {
  constructor(
    private db: PrismaService,
    private cfg: ConfigService,
    private provider: PaymentProviderPort,
    private verifier: WebhookVerificationService,
    private clock: SubscriptionClock,
    private ledger: FinancialLedger,
  ) {}
  private async inquiry(ref: string, order: string | null, id?: string): Promise<Transaction> {
    try {
      return await this.provider.inquire(ref, order, id);
    } catch {
      throw new ServiceUnavailableException('Payment inquiry unavailable');
    }
  }
  async webhook(payload: unknown, signature: unknown): Promise<void> {
    const signed = await this.verifier.verify(payload, signature);
    const event = await this.inquiry('', signed.orderId, signed.transactionId);
    if (String(event.id) !== signed.transactionId || String(event.order.id) !== signed.orderId)
      throw new ConflictException('Provider inquiry mismatch');
    const p = await this.db.payment.findFirst({
      where: {
        provider: 'paymob',
        checkoutKey: { not: null },
        OR: [
          { paymobOrderId: signed.orderId },
          ...(event.order.merchant_order_id
            ? [{ referenceCode: event.order.merchant_order_id }]
            : []),
        ],
      },
    });
    if (!p) {
      await financialEvent(
        this.db,
        'payment.unmatched_transaction',
        null,
        {
          order: signed.orderId,
          transaction: signed.transactionId,
          amountMinor: event.amount_cents,
          currency: event.currency,
        },
        undefined,
        signed.transactionId,
      );
      return;
    }
    if (
      event.owner !== signed.owner ||
      event.order.merchant.id !== Number(this.cfg.get('PAYMOB_MERCHANT_ID')) ||
      event.is_live !== (this.cfg.get('PAYMOB_MODE') === 'live') ||
      event.integration_id !== p.integrationId
    ) {
      await this.flag(p.id, 'merchant_or_integration_mismatch', event);
      return;
    }
    if (event.is_refund || event.is_void) {
      if (
        p.paymobOrderId !== signed.orderId ||
        (event.order.merchant_order_id && event.order.merchant_order_id !== p.referenceCode) ||
        event.currency !== 'EGP'
      ) {
        await this.flag(p.id, 'child_order_mismatch', event);
        return;
      }
      if (!p.providerTxnId || String(event.parent_transaction) !== p.providerTxnId) {
        await this.flag(p.id, 'child_before_capture', event);
        return;
      }
      const original = await this.inquiry(p.referenceCode, p.paymobOrderId, p.providerTxnId);
      if (String(original.id) !== p.providerTxnId) throw new ConflictException();
      await this.apply(
        p.id,
        original,
        'webhook',
        undefined,
        event.is_refund && event.success && !event.pending ? String(event.id) : undefined,
      );
    } else await this.apply(p.id, event, 'webhook');
  }
  async reconcile(referenceCode: string, actorId: string): Promise<void> {
    await requireFinancialAdmin(this.db, actorId);
    const p = await this.db.payment.findFirst({
      where: { referenceCode, provider: 'paymob', checkoutKey: { not: null } },
    });
    if (!p) throw new NotFoundException();
    await financialEvent(this.db, 'payment.inquiry_requested', p.id, {}, actorId);
    const data = await this.inquiry(referenceCode, p.paymobOrderId, p.providerTxnId ?? undefined);
    await this.apply(p.id, data, 'inquiry', actorId);
  }
  async recoverSubscription(id: string): Promise<void> {
    const p = await this.db.payment.findFirst({
      where: {
        id,
        entityType: 'subscription',
        subscriptionPlanId: { not: null },
        provider: 'paymob',
        status: { in: ['pending', 'processing'] },
      },
    });
    if (!p) return;
    const data = await this.inquiry(p.referenceCode, p.paymobOrderId);
    await this.apply(p.id, data, 'recovery');
  }
  private async flag(id: string, reason: string, t: Transaction): Promise<void> {
    await this.db.$transaction(async (tx) => {
      await lockPayment(tx, id);
      await this.review(tx, id, reason, t);
    });
  }
  private async review(
    tx: Prisma.TransactionClient,
    id: string,
    reason: string,
    t: Transaction,
  ): Promise<void> {
    await tx.payment.update({ where: { id }, data: { reviewReason: reason } });
    await financialEvent(
      tx,
      'payment.reconciliation_required',
      id,
      {
        reason,
        transaction: String(t.id),
        order: String(t.order.id),
        amountMinor: t.amount_cents,
        currency: t.currency,
      },
      undefined,
      [t.id, reason, t.amount_cents, t.currency].join('/'),
    );
  }
  private matches(p: Payment, t: Transaction): boolean {
    return (
      (p.entityType === 'consultation' ||
        (p.entityType === 'subscription' && !!p.subscriptionPlanId)) &&
      p.integrationId === t.integration_id &&
      Number(this.cfg.get('PAYMOB_OWNER_ID')) === t.owner &&
      Number(this.cfg.get('PAYMOB_MERCHANT_ID')) === t.order.merchant.id &&
      this.cfg.get('PAYMOB_MODE') !== 'disabled' &&
      t.is_live === (this.cfg.get('PAYMOB_MODE') === 'live') &&
      minor(p.amountEgp) === t.amount_cents &&
      t.currency === 'EGP' &&
      (!p.paymobOrderId || p.paymobOrderId === String(t.order.id)) &&
      (!t.order.merchant_order_id || t.order.merchant_order_id === p.referenceCode) &&
      Boolean(p.paymobOrderId || t.order.merchant_order_id === p.referenceCode)
    );
  }
  private async apply(
    id: string,
    t: Transaction,
    source: string,
    actorId?: string,
    child?: string,
  ): Promise<void> {
    await this.db.$transaction(async (tx) => {
      const initial = await tx.payment.findUniqueOrThrow({ where: { id } });
      if (initial.entityType === 'subscription') await lockOwner(tx, initial.userId);
      await lockPayment(tx, id);
      const p = await tx.payment.findUniqueOrThrow({ where: { id } });
      const fingerprint = [
        t.id,
        t.success,
        t.pending,
        t.is_voided,
        t.is_refunded,
        t.refunded_amount_cents,
        child,
      ].join('/');
      await financialEvent(
        tx,
        'payment.' + source + '_processed',
        id,
        { transaction: String(t.id), ...(child ? { refundTransaction: child } : {}) },
        actorId,
        fingerprint,
      );
      if (
        !this.matches(p, t) ||
        t.is_void ||
        t.is_refund ||
        t.is_voided ||
        t.is_auth ||
        (!t.is_capture && !t.is_standalone_payment)
      )
        return this.review(tx, id, 'transaction_mismatch', t);
      const captured = p.status === 'successful' || p.status === 'refunded';
      if (captured && p.providerTxnId !== String(t.id))
        return this.review(tx, id, 'different_transaction', t);
      if (t.pending || !t.success || t.error_occured) {
        if (captured) return this.review(tx, id, 'capture_state_conflict', t);
        if (!t.pending && p.status !== 'failed' && p.status !== 'cancelled') {
          if (p.renewsId)
            await subscriptionEvent(tx, p.entityId, 'renewal_failed', { paymentId: id });
          await tx.payment.update({ where: { id }, data: { status: 'failed' } });
          await financialEvent(tx, 'payment.failed', id, { transaction: String(t.id) });
        }
        return;
      }
      const refunded = t.refunded_amount_cents ?? 0;
      if (
        refunded > t.amount_cents ||
        refunded < p.refundedAmountEgp.mul(100).toNumber() ||
        (t.is_refunded && !refunded)
      )
        return this.review(tx, id, 'refund_amount_conflict', t);
      if (!captured) {
        let now = this.clock.now();
        let activated = false;
        const subscription = p.entityType === 'subscription';
        const reason = subscription
          ? 'subscription_activation_review'
          : 'capture_without_reservation';
        if (subscription) {
          activated = refunded === 0 && (await activatePeriod(tx, p, now));
        } else {
          await tx.$queryRaw`SELECT id FROM consultations WHERE id=${p.entityId}::uuid FOR UPDATE`;
          now = this.clock.now();
          const updated =
            refunded === 0
              ? await tx.consultation.updateMany({
                  where: {
                    id: p.entityId,
                    patientId: p.userId,
                    type: { in: ['video', 'clinic'] },
                    feeEgp: p.amountEgp,
                    status: 'pending_payment',
                    holdExpiresAt: { gt: now },
                    scheduledAt: { gt: now },
                  },
                  data: { status: 'pending', bookingVersion: { increment: 1 } },
                })
              : { count: 0 };
          activated = updated.count === 1;
          if (activated)
            await recordBookingEvent(tx, p.entityId, 'appointment.confirmed', null, {
              paymentId: p.id,
            });
        }
        await tx.payment.update({
          where: { id },
          data: {
            status: 'successful',
            providerTxnId: String(t.id),
            paymobOrderId: String(t.order.id),
            verifiedAt: activated ? now : null,
            reviewReason: activated ? null : reason,
          },
        });
        await financialEvent(tx, 'payment.confirmed', id, { activated });
        if (!activated) await this.review(tx, id, reason, t);
        await tx.invoice.create({
          data: { paymentId: id, userId: p.userId, invoiceNumber: 'NLX-' + id },
        });
        await financialEvent(tx, 'invoice.created', id);
      }
      if (refunded > p.refundedAmountEgp.mul(100).toNumber()) {
        const reservation = await tx.paymentRefund.findFirst({
          where: { paymentId: id, status: { in: ['pending', 'review'] } },
        });
        const matched =
          reservation && reservation.baselineMinor + reservation.amountMinor === refunded;
        if (matched)
          await tx.paymentRefund.update({
            where: { id: reservation.id },
            data: { status: 'confirmed' },
          });
        await tx.payment.update({
          where: { id },
          data: {
            refundedAmountEgp: new Prisma.Decimal(refunded).div(100),
            status: refunded === t.amount_cents ? 'refunded' : 'successful',
            refundedAt: new Date(),
            refundedByAdminId: matched ? reservation.actorId : undefined,
            providerRefundTxnId: child,
            ...(matched && p.reviewReason === 'refund_uncertain' ? { reviewReason: null } : {}),
          },
        });
        await financialEvent(tx, 'payment.refunded', id, {
          totalMinor: refunded,
          ...(child ? { transaction: child } : {}),
        });
        if (p.entityType === 'subscription') {
          await subscriptionEvent(tx, p.entityId, 'refund_review', {
            paymentId: id,
            refundedMinor: refunded,
          });
          await this.review(tx, id, 'subscription_refund_review', t);
        } else if (!matched) await this.review(tx, id, 'external_refund', t);
      }
      if (
        p.entityType === 'consultation' &&
        (!captured || refunded > p.refundedAmountEgp.mul(100).toNumber())
      )
        await this.ledger.paymentChanged(tx, id, p.refundedAmountEgp);
    });
  }
}
