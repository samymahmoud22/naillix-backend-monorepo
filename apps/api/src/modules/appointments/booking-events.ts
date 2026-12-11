import { Prisma, UserRole } from '@prisma/client';
import type { BookingEvent } from './booking-policy';

// Audit rows are the committed event journal. A future delivery consumer uses
// the row UUID as its deduplication key. Payloads omit notes and scan references.
export async function recordBookingEvent(
  tx: Prisma.TransactionClient,
  id: string,
  action: BookingEvent,
  actor: { id: string; role: UserRole } | null,
  metadata: Prisma.InputJsonObject,
): Promise<void> {
  await tx.auditLog.create({
    data: {
      targetType: 'consultation',
      targetId: id,
      action,
      actorId: actor?.id,
      actorRole: actor?.role,
      metadata,
    },
  });
}

export async function expireHold(
  tx: Prisma.TransactionClient,
  id: string,
  now: Date,
): Promise<void> {
  const updated = await tx.consultation.updateMany({
    where: { id, status: 'pending_payment', holdExpiresAt: { lte: now } },
    data: { status: 'canceled', canceledAt: now, bookingVersion: { increment: 1 } },
  });
  if (updated.count)
    await recordBookingEvent(tx, id, 'appointment.cancelled', null, {
      previousStatus: 'pending_payment',
      cause: 'hold_expired',
    });
}
