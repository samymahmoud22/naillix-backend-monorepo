import { Global, Injectable, Module } from '@nestjs/common';
import { Prisma, type FinanceEntry, type Payment, type Consultation } from '@prisma/client';
import { CommissionPolicy, fee, money } from './commission-policy';
export type Tx = Prisma.TransactionClient;
export async function event(
  tx: Tx,
  id: string,
  action: string,
  actorId?: string,
  metadata: Prisma.InputJsonObject = {},
): Promise<void> {
  await tx.auditLog.create({
    data: {
      targetType: 'settlement',
      targetId: id,
      action: 'finance.' + action,
      actorId,
      metadata,
    },
  });
}
export async function issue(tx: Tx, sourceId: string, reason: string): Promise<void> {
  const saved = await tx.settlementIssue.createMany({
    data: [{ sourceId, reason }],
    skipDuplicates: true,
  });
  if (saved.count) await event(tx, sourceId, 'review_required', undefined, { reason });
}
export function source(
  p: Payment,
  c: Consultation,
): Pick<FinanceEntry, 'doctorId' | 'paymentId' | 'consultationId' | 'visitType' | 'reference'> {
  return {
    doctorId: c.doctorId,
    paymentId: p.id,
    consultationId: c.id,
    visitType: c.type,
    reference: p.referenceCode,
  };
}
export function evidence(p: Payment, c: Consultation): boolean {
  return (
    p.entityType === 'consultation' &&
    p.entityId === c.id &&
    p.userId === c.patientId &&
    !!p.verifiedAt &&
    p.verifiedAt <= new Date() &&
    (!c.holdExpiresAt || p.verifiedAt <= c.holdExpiresAt) &&
    !!p.providerTxnId &&
    p.amountEgp.eq(c.feeEgp) &&
    p.amountEgp.gt(0) &&
    ['successful', 'refunded'].includes(p.status)
  );
}
export function eligible(p: Payment, c: Consultation): boolean {
  return (
    evidence(p, c) &&
    p.status === 'successful' &&
    !p.reviewReason &&
    p.refundedAmountEgp.eq(0) &&
    c.type !== 'chat' &&
    c.status === 'completed' &&
    !!c.completedAt &&
    !!c.startedAt &&
    c.completedAt >= c.startedAt &&
    c.completedAt <= new Date() &&
    p.verifiedAt! <= c.completedAt
  );
}
export async function post(
  tx: Tx,
  data: Prisma.FinanceEntryUncheckedCreateInput,
): Promise<boolean> {
  const row = await tx.financeEntry.createMany({ data: [data], skipDuplicates: true });
  if (row.count)
    await event(tx, data.settlementId ?? data.paymentId, data.kind, data.actorId ?? undefined, {
      key: data.key,
    });
  return !!row.count;
}
@Injectable()
export class FinancialLedger {
  constructor(private policy: CommissionPolicy) {}
  async capture(tx: Tx, p: Payment, c: Consultation): Promise<void> {
    if (!evidence(p, c)) return;
    await post(tx, {
      ...source(p, c),
      kind: 'capture',
      key: 'capture:' + p.id,
      amount: p.amountEgp,
      at: p.verifiedAt!,
    });
  }
  async paymentChanged(tx: Tx, id: string, previous: Prisma.Decimal): Promise<void> {
    const p = await tx.payment.findUniqueOrThrow({ where: { id } });
    const c = await tx.consultation.findUnique({ where: { id: p.entityId } });
    if (!c || !evidence(p, c)) return;
    await this.capture(tx, p, c);
    const delta = p.refundedAmountEgp.minus(previous);
    if (delta.lte(0)) return;
    if (p.refundedAmountEgp.gt(p.amountEgp)) throw Error('Refund exceeds capture');
    await post(tx, {
      ...source(p, c),
      kind: 'refund',
      key: 'refund:' + id + ':' + p.refundedAmountEgp.toFixed(2),
      amount: delta.neg(),
    });
    const item = await tx.settlementItem.findUnique({
      where: { consultationId: c.id },
      include: { settlement: true },
    });
    if (item) {
      const s = item.settlement;
      await issue(tx, s.id, 'refund_' + s.status);
      if (['pending', 'approved', 'failed'].includes(s.status))
        await tx.settlement.updateMany({
          where: { id: s.id, status: s.status },
          data: { status: 'review' },
        });
    } else if (c.status === 'completed') await issue(tx, id, 'refund_before_allocation');
  }
  async accrue(tx: Tx, c: Consultation): Promise<void> {
    const payments = await tx.payment.findMany({
      where: { entityId: c.id, entityType: 'consultation', verifiedAt: { not: null } },
    });
    if (payments.length !== 1 || !eligible(payments[0], c)) return;
    const p = payments[0];
    await this.capture(tx, p, c);
    const snap = this.policy.snapshot(c.completedAt!);
    const meta = source(p, c);
    const created = await post(tx, {
      ...meta,
      kind: 'earning',
      key: 'earning:' + c.id,
      amount: p.amountEgp,
      at: c.completedAt!,
      ...snap,
    });
    if (created && snap)
      await post(tx, {
        ...meta,
        kind: 'commission',
        key: 'commission:' + p.id,
        amount: fee(p.amountEgp, snap.rateBps).neg(),
        ...snap,
        at: c.completedAt!,
      });
  }
}
export function net(e: FinanceEntry): Prisma.Decimal | null {
  return e.rateBps === null || !e.policy ? null : e.amount.minus(fee(e.amount, e.rateBps));
}
export const sum = (values: Prisma.Decimal[]): Prisma.Decimal =>
  values.reduce((a, v) => a.plus(v), money(0));
@Global()
@Module({
  providers: [FinancialLedger, CommissionPolicy],
  exports: [FinancialLedger, CommissionPolicy],
})
export class FinancialLedgerModule {}
