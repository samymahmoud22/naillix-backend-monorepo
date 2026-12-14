import { Injectable, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, type FinanceEntry } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { net, sum, issue, event, post, eligible, type Tx } from './financial-ledger';
import { destination } from './bank.service';
import type { cycle } from './settlement-policy';
export const detail = {
  items: { include: { earning: true } },
  attempts: { orderBy: { number: 'desc' } },
} as const;
export type Batch = Prisma.SettlementGetPayload<{ include: typeof detail }>;
export async function lockBatch(tx: Tx, id: string): Promise<Batch> {
  await tx.$queryRaw`SELECT p.id FROM payments p JOIN settlement_items i ON i.payment_id=p.id WHERE i.settlement_id=${id}::uuid ORDER BY p.id FOR UPDATE OF p`;
  await tx.$queryRaw`SELECT id FROM settlements WHERE id=${id}::uuid FOR UPDATE`;
  const s = await tx.settlement.findUnique({ where: { id }, include: detail });
  if (!s) throw new NotFoundException();
  return s;
}
export function fact(
  e: FinanceEntry,
): Pick<FinanceEntry, 'reference' | 'doctorId' | 'paymentId' | 'consultationId' | 'visitType'> {
  return {
    reference: e.reference,
    doctorId: e.doctorId,
    paymentId: e.paymentId,
    consultationId: e.consultationId,
    visitType: e.visitType,
  };
}
export async function clear(tx: Tx, e: FinanceEntry): Promise<boolean> {
  const p = await tx.payment.findUnique({
    where: { id: e.paymentId },
    include: { refunds: { where: { status: { in: ['pending', 'review'] } } } },
  });
  const c = await tx.consultation.findUnique({ where: { id: e.consultationId } });
  if (
    !p ||
    !c ||
    !eligible(p, c) ||
    p.refunds.length ||
    c.doctorId !== e.doctorId ||
    !p.amountEgp.eq(e.amount) ||
    e.currency !== 'EGP' ||
    e.kind !== 'earning'
  )
    return false;
  const entries = await tx.financeEntry.findMany({ where: { paymentId: p.id } });
  if (
    (await tx.payment.count({
      where: { entityType: 'consultation', entityId: c.id, verifiedAt: { not: null } },
    })) !== 1
  )
    return false;
  const due = net(e);
  return (
    !!due &&
    due.gt(0) &&
    entries.some((x) => x.kind === 'capture' && x.amount.eq(e.amount)) &&
    !entries.some((x) => x.kind === 'correction' || x.kind === 'refund') &&
    entries.some(
      (x) =>
        x.kind === 'commission' &&
        x.amount.plus(e.amount).eq(due) &&
        x.rateBps === e.rateBps &&
        x.policy === e.policy,
    )
  );
}
export function balanced(s: Batch): boolean {
  if (
    !s.batchKey ||
    !s.gross ||
    !s.commission ||
    !s.items.length ||
    s.consultationsCount !== s.items.length
  )
    return false;
  if (
    !s.items.every(
      (i) =>
        i.earning &&
        i.earning.doctorId === s.doctorId &&
        i.earning.consultationId === i.consultationId &&
        i.earning.paymentId === i.paymentId &&
        net(i.earning)?.eq(i.amountEgp),
    )
  )
    return false;
  return (
    sum(s.items.map((i) => i.earning!.amount)).eq(s.gross) &&
    sum(s.items.map((i) => i.amountEgp)).eq(s.totalEgp) &&
    s.totalEgp.plus(s.commission).eq(s.gross)
  );
}
export async function verifyBatch(tx: Tx, s: Batch): Promise<void> {
  if (!balanced(s)) throw new ConflictException('Review totals');
  const d = await tx.doctorProfile.findUniqueOrThrow({
    where: { userId: s.doctorId },
    include: { user: { select: { status: true, deletedAt: true } } },
  });
  if (
    !s.bankRef ||
    s.bankRef !== destination(d.payoutBankIbanEnc) ||
    d.user.status !== 'active' ||
    d.user.deletedAt ||
    d.verificationStatus !== 'verified'
  )
    throw new ConflictException('Destination or account review required');
  for (const i of s.items)
    if (
      !i.earning ||
      !(await clear(tx, i.earning)) ||
      !(await tx.financeEntry.count({
        where: {
          paymentId: i.paymentId,
          kind: 'allocation',
          settlementId: s.id,
          amount: i.amountEgp,
        },
      }))
    )
      throw new ConflictException('Review financial evidence');
}
@Injectable()
export class SettlementCalculation {
  constructor(private db: PrismaService) {}
  async prepare(doctorId: string, window: ReturnType<typeof cycle>): Promise<string | null> {
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT user_id FROM doctor_profiles WHERE user_id=${doctorId}::uuid FOR UPDATE`;
      const batchKey = doctorId + ':' + window.day.toISOString().slice(0, 10);
      const prior = await tx.settlement.findUnique({ where: { batchKey } });
      if (prior) return prior.id;
      const candidates = await tx.financeEntry.findMany({
        where: {
          doctorId,
          kind: 'earning',
          item: null,
          at: { lt: window.cutoff },
          policy: { not: null },
        },
        orderBy: { paymentId: 'asc' },
      });
      if (!candidates.length) return null;
      const d = await tx.doctorProfile.findUnique({
        where: { userId: doctorId },
        include: { user: { select: { status: true, deletedAt: true } } },
      });
      if (!d) return null;
      const bankRef = destination(d.payoutBankIbanEnc);
      if (
        !bankRef ||
        !d.payoutBankLast4 ||
        d.verificationStatus !== 'verified' ||
        d.user.status !== 'active' ||
        d.user.deletedAt
      ) {
        await issue(tx, doctorId, 'destination_or_account_review');
        return null;
      }
      const rows: FinanceEntry[] = [];
      for (const e of candidates) {
        await tx.$queryRaw`SELECT id FROM payments WHERE id=${e.paymentId}::uuid FOR UPDATE`;
        if (
          (await clear(tx, e)) &&
          !(await tx.settlementItem.count({ where: { consultationId: e.consultationId } }))
        )
          rows.push(e);
      }
      if (!rows.length) return null;
      const gross = sum(rows.map((e) => e.amount)),
        totalEgp = sum(rows.map((e) => net(e)!));
      const s = await tx.settlement.create({
        data: {
          doctorId,
          batchKey,
          periodStart: new Date(Math.min(...rows.map((e) => +e.at))),
          periodEnd: window.day,
          scheduledPayoutDate: window.day,
          cutoffAt: window.cutoff,
          bankLast4: d.payoutBankLast4,
          bankRef,
          gross,
          commission: gross.minus(totalEgp),
          totalEgp,
          consultationsCount: rows.length,
        },
      });
      for (const e of rows) {
        const amount = net(e)!;
        await tx.settlementItem.create({
          data: {
            settlementId: s.id,
            paymentId: e.paymentId,
            consultationId: e.consultationId,
            earningId: e.id,
            amountEgp: amount,
          },
        });
        if (
          !(await post(tx, {
            ...fact(e),
            kind: 'allocation',
            key: 'allocation:' + e.id,
            amount,
            settlementId: s.id,
          }))
        )
          throw new ConflictException();
      }
      await event(tx, s.id, 'prepared');
      return s.id;
    });
  }
}
