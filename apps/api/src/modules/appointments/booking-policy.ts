import { ConflictException } from '@nestjs/common';
import { ConsultationStatus, ConsultationType } from '@prisma/client';

export const activeStatuses: ConsultationStatus[] = ['pending_payment', 'pending', 'scheduled'];
export const HOLD_MS = 15 * 60_000;
export type VisitType = 'clinic' | 'video';
export type BookingEvent =
  | 'appointment.created'
  | 'appointment.rescheduled'
  | 'appointment.cancelled'
  | 'appointment.confirmed'
  | 'appointment.reminder';
export function canChange(
  row: {
    type: ConsultationType;
    status: ConsultationStatus;
    scheduledAt: Date;
    holdExpiresAt: Date | null;
  },
  now: Date,
): void {
  if (
    row.type === 'chat' ||
    !activeStatuses.includes(row.status) ||
    row.scheduledAt <= now ||
    (row.status === 'pending_payment' && row.holdExpiresAt && row.holdExpiresAt <= now)
  )
    throw new ConflictException('Appointment can no longer be changed');
}
export function cancellationWindow(at: Date, now: Date): 'free_window' | 'policy_pending' {
  return +at - +now >= 2 * 3600_000 ? 'free_window' : 'policy_pending';
}
