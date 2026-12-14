import { Injectable, ConflictException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { issue, sum, net, eligible, post, evidence } from './financial-ledger';
import { balanced, detail, fact } from './settlement-calculation';
import { FinancePermissions, type Actor } from './settlement-policy';
import { lockPayment, requireFinancialAdmin } from '../payments/financial-audit';
@Injectable()
export class SettlementReconciliation {
  constructor(
    private db: PrismaService,
    private auth: FinancePermissions,
  ) {}
  async checkPayment(id: string): Promise<void> {
    await this.db.$transaction(async (tx) => {
      await lockPayment(tx, id);
      const p = await tx.payment.findUnique({ where: { id } });
      if (!p || p.entityType !== 'consultation') return;
      if (!p.verifiedAt) {
        if (await tx.financeEntry.count({ where: { paymentId: id } }))
          await issue(tx, id, 'invalid_capture');
        return;
      }
      const c = await tx.consultation.findUnique({ where: { id: p.entityId } });
      if (!c || !evidence(p, c)) return issue(tx, id, 'invalid_capture');
      const rows = await tx.financeEntry.findMany({ where: { paymentId: id } });
      if (
        !rows.some(
          (e) => e.kind === 'capture' && e.amount.eq(p.amountEgp) && e.doctorId === c.doctorId,
        )
      )
        await issue(tx, id, 'missing_capture');
      const earned = rows.filter((e) => e.kind === 'earning');
      if (eligible(p, c) && !earned.length) await issue(tx, id, 'missing_accrual');
      if (earned.length > 1) await issue(tx, id, 'duplicate_accrual');
      const e = earned[0];
      if (e) {
        const due = net(e);
        if (e.doctorId !== c.doctorId || !e.amount.eq(p.amountEgp) || c.status !== 'completed')
          await issue(tx, id, 'invalid_earning');
        if (
          due &&
          !rows.some(
            (x) =>
              x.kind === 'commission' && x.rateBps === e.rateBps && x.amount.plus(e.amount).eq(due),
          )
        )
          await issue(tx, id, 'commission_mismatch');
        const allocations = rows.filter((x) => x.kind === 'allocation');
        if (
          allocations.length > 1 ||
          allocations.length !== (await tx.settlementItem.count({ where: { paymentId: id } }))
        )
          await issue(tx, id, 'allocation_mismatch');
      }
      if (
        !sum(rows.filter((x) => x.kind === 'refund').map((x) => x.amount))
          .neg()
          .eq(p.refundedAmountEgp)
      )
        await issue(tx, id, 'refund_mismatch');
    });
  }
  async checkBatch(id: string): Promise<void> {
    await this.db.$transaction(
      async (tx) => {
        const s = await tx.settlement.findUnique({ where: { id }, include: detail });
        if (!s) return;
        if (!balanced(s)) await issue(tx, id, 'total_mismatch');
        const paid = s.attempts.filter((a) => a.status === 'paid' && a.confirmation);
        const entries = await tx.financeEntry.findMany({ where: { settlementId: id } });
        if (
          s.status === 'paid' &&
          (!s.paidAt ||
            paid.length !== 1 ||
            !sum(entries.filter((e) => e.kind === 'payout').map((e) => e.amount)).eq(s.totalEgp))
        )
          await issue(tx, id, 'unverified_payout');
        if (s.status !== 'paid' && (paid.length || entries.some((e) => e.kind === 'payout')))
          await issue(tx, id, 'orphan_confirmation');
        const reserved = sum(
          entries.filter((e) => e.kind === 'reserve' || e.kind === 'reversal').map((e) => e.amount),
        );
        if (!reserved.eq(['paid', 'processing', 'retrying'].includes(s.status) ? s.totalEgp : 0))
          await issue(tx, id, 'reserve_mismatch');
        if (
          s.status !== 'paid' &&
          !(await tx.doctorProfile.count({
            where: {
              userId: s.doctorId,
              verificationStatus: 'verified',
              user: { status: 'active', deletedAt: null },
            },
          }))
        )
          await issue(tx, id, 'account_review');
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
  // Internal operation only. Reverse a documented invalid accrual and its matching commission in full.
  async compensate(actor: Actor, paymentId: string): Promise<void> {
    this.auth.require(actor, 'APPROVERS');
    await this.db.$transaction(async (tx) => {
      await requireFinancialAdmin(tx, actor.id);
      await lockPayment(tx, paymentId);
      if (
        !(await tx.settlementIssue.count({
          where: { sourceId: paymentId, reason: 'invalid_earning' },
        })) ||
        (await tx.settlementItem.count({ where: { paymentId } }))
      )
        throw new ConflictException();
      const entries = await tx.financeEntry.findMany({
        where: { paymentId, kind: { in: ['earning', 'commission'] } },
      });
      for (const e of entries)
        await post(tx, {
          ...fact(e),
          kind: 'correction',
          amount: e.amount.neg(),
          reversesId: e.id,
          actorId: actor.id,
          key: 'correction:' + e.id,
        });
    });
  }
  async scan(): Promise<void> {
    const payments = await this.db.payment.findMany({
      where: {
        entityType: 'consultation',
        OR: [{ verifiedAt: { not: null } }, { status: { in: ['successful', 'refunded'] } }],
      },
      select: { id: true },
    });
    for (const p of payments) await this.checkPayment(p.id);
    const batches = await this.db.settlement.findMany({ select: { id: true } });
    for (const s of batches) await this.checkBatch(s.id);
  }
  async unknownConfirmation(reference: string): Promise<void> {
    if (!(await this.db.payoutAttempt.count({ where: { id: reference } })))
      await issue(this.db, reference, 'unknown_confirmation');
  }
}
