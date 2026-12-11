import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Temporal } from '@js-temporal/polyfill';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { DoctorsService } from '../doctors/doctors.service';
import { availableSlots, dayBounds, localDate } from './schedule';
import { activeStatuses, canChange, VisitType } from './booking-policy';
import { AvailabilityDto, SlotQuery } from './appointments.dto';

const providerFields = {
  user: { select: { timezone: true } },
  sessionDurationMin: true,
  videoFeeEgp: true,
  clinicFeeEgp: true,
  clinicAddress: true,
  availabilitySlots: {
    where: { isAvailable: true },
    select: { dayOfWeek: true, startTime: true, endTime: true, isAvailable: true },
  },
} satisfies Prisma.DoctorProfileSelect;
type Provider = Prisma.DoctorProfileGetPayload<{ select: typeof providerFields }>;
@Injectable()
export class BookingCalendar {
  constructor(
    private readonly db: PrismaService,
    private readonly doctors: DoctorsService,
  ) {}
  async provider(
    tx: Prisma.TransactionClient,
    id: string,
    type: VisitType,
    now: Date,
  ): Promise<Provider> {
    const doctor = await tx.doctorProfile.findFirst({
      where: {
        AND: [{ userId: id }, this.doctors.buildEligibleDoctorWhere({}, now)],
      },
      select: providerFields,
    });
    if (!doctor || (type === 'clinic' && !doctor.clinicAddress))
      throw new NotFoundException('Bookable doctor unavailable');
    return doctor;
  }
  private async times(
    tx: Prisma.TransactionClient,
    id: string,
    p: Provider,
    date: string,
    now: Date,
    duration: number,
    ignoreId?: string,
  ): Promise<Date[]> {
    const zone = p.user.timezone;
    const bounds = dayBounds(date, zone);
    // The existing database check caps every consultation at 45 minutes.
    const occupied = await tx.consultation.findMany({
      where: {
        doctorId: id,
        id: ignoreId ? { not: ignoreId } : undefined,
        status: { in: activeStatuses },
        scheduledAt: { gte: new Date(bounds.start - 45 * 60000), lt: new Date(bounds.end) },
        OR: [
          { status: { not: 'pending_payment' } },
          { holdExpiresAt: null },
          { holdExpiresAt: { gt: now } },
        ],
      },
      select: { scheduledAt: true, durationMin: true },
    });
    return availableSlots(
      date,
      zone,
      p.availabilitySlots,
      duration,
      occupied,
      now,
      p.sessionDurationMin,
    );
  }
  async list(actor: AuthenticatedUser, id: string, q: SlotQuery): Promise<AvailabilityDto> {
    return this.db.$transaction(
      async (tx) => {
        const now = new Date();
        const provider = await this.provider(tx, id, q.type, now);
        let duration = provider.sessionDurationMin;
        if (q.appointmentId) {
          const appt = await tx.consultation.findFirst({
            where: { id: q.appointmentId, doctorId: id, patientId: actor.id, type: q.type },
          });
          if (!appt) throw new NotFoundException('Appointment not found');
          canChange(appt, now);
          duration = appt.durationMin;
        }
        const displayTimezone = q.timezone ?? actor.timezone;
        dayBounds(q.date, displayTimezone);
        const starts = await this.times(tx, id, provider, q.date, now, duration, q.appointmentId);
        return {
          doctorTimezone: provider.user.timezone,
          displayTimezone,
          durationMin: duration,
          slots: starts.map((at) => ({
            scheduledAt: at,
            endsAt: new Date(+at + duration * 60000),
            localStart: Temporal.Instant.fromEpochMilliseconds(+at)
              .toZonedDateTimeISO(displayTimezone)
              .toString(),
          })),
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
  async validate(
    tx: Prisma.TransactionClient,
    id: string,
    type: VisitType,
    at: Date,
    now: Date,
    existing?: { id: string; durationMin: number },
  ): Promise<Provider> {
    if (at <= now) throw new BadRequestException('Choose a future appointment');
    const p = await this.provider(tx, id, type, now);
    const times = await this.times(
      tx,
      id,
      p,
      localDate(at, p.user.timezone),
      now,
      existing?.durationMin ?? p.sessionDurationMin,
      existing?.id,
    );
    if (!times.some((t) => +t === +at)) throw new ConflictException('Appointment slot unavailable');
    return p;
  }
}
