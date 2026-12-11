import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Consultation, Prisma } from '@prisma/client';
export const verifiedPayment = Prisma.sql`p.entity_type='consultation' AND p.entity_id=c.id AND p.user_id=c.patient_id
 AND p.status='successful' AND p.verified_at IS NOT NULL AND p.verified_at <= CURRENT_TIMESTAMP AND p.provider_txn_id IS NOT NULL
 AND (c.hold_expires_at IS NULL OR p.verified_at <= c.hold_expires_at) AND p.amount_egp=c.fee_egp AND p.refunded_amount_egp=0`;
export async function requirePayment(tx: Prisma.TransactionClient, id: string): Promise<void> {
  const paid = await tx.$queryRaw<
    { id: string }[]
  >`SELECT p.id FROM payments p JOIN consultations c ON c.id=${id}::uuid WHERE ${verifiedPayment} FOR SHARE OF p`;
  if (!paid.length) throw new ForbiddenException('Verified consultation payment required');
}
export function endTime(c: Pick<Consultation, 'scheduledAt' | 'durationMin'>): Date {
  return new Date(+c.scheduledAt + c.durationMin * 60000);
}
export function requireWindow(c: Consultation, now: Date, video: boolean): void {
  if (
    c.status !== 'scheduled' ||
    (video && c.type !== 'video') ||
    c.type === 'chat' ||
    +now < +c.scheduledAt - (video ? 5 * 60000 : 0) ||
    now >= endTime(c)
  )
    throw new ConflictException('Consultation window is closed');
}
export function requirePending(c: Consultation): void {
  if (c.type === 'chat' || c.status !== 'pending')
    throw new ConflictException('Pending clinic or video request required');
}
