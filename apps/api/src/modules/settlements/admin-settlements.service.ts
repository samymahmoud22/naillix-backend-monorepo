import { Injectable, ConflictException, ServiceUnavailableException } from '@nestjs/common';
import type { SettlementStatus } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { FinancePermissions, transition, type Actor } from './settlement-policy';
import { event, issue, post, type Tx } from './financial-ledger';
import { lockBatch, verifyBatch, fact, type Batch } from './settlement-calculation';
import { PayoutProviderPort, type Result, type Transfer } from './payout-provider';
import { requireFinancialAdmin } from '../payments/financial-audit';
function transfer(s: Pick<Batch, 'totalEgp' | 'bankRef'>, reference: string): Transfer {
  return { reference, amount: s.totalEgp.toFixed(2), destination: s.bankRef!, currency: 'EGP' };
}
async function entries(
  tx: Tx,
  s: Batch,
  kind: 'reserve' | 'payout' | 'reversal',
  attempt: string,
  actorId?: string,
): Promise<void> {
  for (const i of s.items) {
    if (
      !i.earning ||
      !(await post(tx, {
        ...fact(i.earning),
        settlementId: s.id,
        actorId,
        amount: kind === 'reversal' ? i.amountEgp.neg() : i.amountEgp,
        kind,
        key: [kind, attempt, i.id].join(':'),
      }))
    )
      throw new ConflictException('Duplicate transfer');
  }
}
@Injectable()
export class AdminSettlements {
  constructor(
    private db: PrismaService,
    private auth: FinancePermissions,
    private provider: PayoutProviderPort,
  ) {}
  async decide(actor: Actor, id: string, status: 'approved' | 'review'): Promise<SettlementStatus> {
    this.auth.require(actor, 'APPROVERS');
    return this.db.$transaction(async (tx) => {
      await requireFinancialAdmin(tx, actor.id);
      const s = await lockBatch(tx, id);
      transition(s.status, status);
      if (status === 'approved') await verifyBatch(tx, s);
      else await issue(tx, id, 'administrator_review');
      await tx.settlement.update({ where: { id }, data: { status } });
      await event(tx, id, status, actor.id);
      return status;
    });
  }
  async payout(actor: Actor, id: string): Promise<SettlementStatus> {
    this.auth.require(actor, 'OPERATORS');
    return this.send(id, actor);
  }
  async retryFailed(id: string): Promise<void> {
    if (!this.provider.enabled) return;
    const s = await this.db.settlement.findUniqueOrThrow({
      where: { id },
      include: { attempts: true },
    });
    if (s.status !== 'failed' || s.attempts.length !== 1) return;
    const t = transfer(s, s.attempts[0].id);
    const r = await this.provider.inquire(t);
    if (!this.matches(t, r) || r.outcome !== 'failed') {
      await issue(this.db, id, 'retry_inquiry_conflict');
      return;
    }
    await this.send(id);
  }
  private async send(id: string, actor?: Actor): Promise<SettlementStatus> {
    if (!this.provider.enabled)
      throw new ServiceUnavailableException('PENDING_PROVIDER_CONFIGURATION');
    const t = await this.db.$transaction(async (tx) => {
      if (actor) await requireFinancialAdmin(tx, actor.id);
      const s = await lockBatch(tx, id);
      const status = actor ? 'processing' : 'retrying';
      transition(s.status, status);
      if (s.attempts.length !== (actor ? 0 : 1)) throw new ConflictException();
      await verifyBatch(tx, s);
      const a = await tx.payoutAttempt.create({
        data: { settlementId: id, number: s.attempts.length + 1 },
      });
      await tx.settlement.update({ where: { id }, data: { status } });
      await entries(tx, s, 'reserve', a.id, actor?.id);
      await event(tx, id, status, actor?.id, { reference: a.id });
      return transfer(s, a.id);
    });
    return this.observe(id, t, false);
  }
  async recover(id: string): Promise<SettlementStatus> {
    const a = await this.db.payoutAttempt.findFirst({
      where: { settlementId: id, status: 'processing' },
      include: { settlement: true },
    });
    if (!a || !this.provider.enabled) throw new ConflictException();
    return this.observe(id, transfer(a.settlement, a.id), true);
  }
  private matches(t: Transfer, r: Result): boolean {
    return (
      t.reference === r.reference &&
      t.amount === r.amount &&
      t.currency === r.currency &&
      t.destination === r.destination
    );
  }
  private async observe(id: string, t: Transfer, query: boolean): Promise<SettlementStatus> {
    let result: Result | undefined;
    try {
      result = query ? await this.provider.inquire(t) : await this.provider.submit(t);
    } catch {
      result = undefined;
    }
    return this.db.$transaction(async (tx) => {
      const s = await lockBatch(tx, id);
      const a = s.attempts[0];
      if (!a || a.id !== t.reference || a.status !== 'processing') return s.status;
      if (
        !result ||
        !this.matches(transfer(s, a.id), result) ||
        !['paid', 'failed'].includes(result.outcome) ||
        (result.outcome === 'paid' && !result.confirmation)
      ) {
        await issue(tx, id, 'unknown_transfer');
        return s.status;
      }
      const paid = result.outcome === 'paid';
      const status = paid ? 'paid' : 'failed';
      transition(s.status, status);
      await tx.payoutAttempt.update({
        where: { id: a.id },
        data: { status, confirmation: paid ? result.confirmation : null },
      });
      await tx.settlement.update({
        where: { id },
        data: { status, paidAt: paid ? new Date() : null },
      });
      await entries(tx, s, paid ? 'payout' : 'reversal', a.id);
      await event(tx, id, status, undefined, { reference: a.id });
      return status;
    });
  }
}
