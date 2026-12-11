import { createHash } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import type { EnvConfig } from '../../common/config/env.validation';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Consultation, Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import {
  AuthorizationPolicyService,
  PermissionAction,
} from '../../common/policies/authorization-policy.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ScanAccess } from '../scans/scan-access';
import { BookingCalendar } from './booking-calendar';
import { BookingExpiry } from './booking-expiry';
import { expireHold, recordBookingEvent } from './booking-events';
import { activeStatuses, cancellationWindow, canChange } from './booking-policy';
import { dayBounds, instant, localDate } from './schedule';
import {
  AppointmentDetail,
  AppointmentFilters,
  AppointmentPage,
  AppointmentSummary,
  BookingReceipt,
  CancelAppointment,
  CancelReceipt,
  CreateAppointment,
  MoveAppointment,
  MoveReceipt,
} from './appointments.dto';

const fields = {
  id: true,
  patientId: true,
  doctorId: true,
  type: true,
  status: true,
  scheduledAt: true,
  durationMin: true,
  feeEgp: true,
  holdExpiresAt: true,
  bookingVersion: true,
} satisfies Prisma.ConsultationSelect;
type SummaryRow = Prisma.ConsultationGetPayload<{ select: typeof fields }>;
function summary(row: SummaryRow): AppointmentSummary {
  return {
    id: row.id,
    doctorId: row.doctorId,
    patientId: row.patientId,
    type: row.type,
    status: row.status,
    scheduledAt: row.scheduledAt,
    durationMin: row.durationMin,
    feeEgp: row.feeEgp.toFixed(2),
    holdExpiresAt: row.holdExpiresAt,
    version: row.bookingVersion,
  };
}
function receipt(row: SummaryRow, replayed: boolean): BookingReceipt {
  return {
    appointment: summary(row),
    replayed,
    payment:
      row.status === 'pending_payment'
        ? {
            appointmentId: row.id,
            doctorId: row.doctorId,
            patientId: row.patientId,
            amount: row.feeEgp.toFixed(2),
            currency: 'EGP',
            state: 'pending_payment',
          }
        : null,
  };
}

@Injectable()
export class AppointmentsService {
  constructor(
    private readonly db: PrismaService,
    private readonly calendar: BookingCalendar,
    private readonly expiry: BookingExpiry,
    private readonly auth: AuthorizationPolicyService,
    private readonly scans: ScanAccess,
    private readonly config: ConfigService<EnvConfig, true>,
  ) {}
  private scope(actor: AuthenticatedUser): Prisma.ConsultationWhereInput {
    this.auth.assertPermission(actor, PermissionAction.CONSULTATION_PARTICIPATE);
    return actor.role === 'patient' ? { patientId: actor.id } : { doctorId: actor.id };
  }
  private async owned(
    tx: Prisma.TransactionClient,
    actor: AuthenticatedUser,
    id: string,
  ): Promise<Consultation> {
    const row = await tx.consultation.findFirst({ where: { id, ...this.scope(actor) } });
    if (!row) throw new NotFoundException('Appointment not found');
    return row;
  }
  private async requireActivePatient(
    tx: Prisma.TransactionClient,
    actor: AuthenticatedUser,
  ): Promise<void> {
    const patient = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM users WHERE id=${actor.id}::uuid AND role='patient' AND status='active' AND deleted_at IS NULL AND email_verified_at IS NOT NULL FOR SHARE`;
    if (!patient.length) throw new ForbiddenException('Active patient required');
  }
  private async lockDoctor(tx: Prisma.TransactionClient, id: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM users WHERE id=${id}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT user_id FROM doctor_profiles WHERE user_id=${id}::uuid FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM subscriptions WHERE user_id=${id}::uuid FOR SHARE`;
  }
  private async expireDue(
    tx: Prisma.TransactionClient,
    scope: Prisma.ConsultationWhereInput,
    now: Date,
  ): Promise<void> {
    const due = await tx.consultation.findMany({
      where: { ...scope, status: 'pending_payment', holdExpiresAt: { lte: now } },
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    for (const row of due) await expireHold(tx, row.id, now);
  }
  private async write<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    try {
      return await this.db.executeInTransaction(work);
    } catch (error) {
      if (
        PrismaService.isUniqueConstraintViolation(error) ||
        PrismaService.isSerializationConflict(error) ||
        (error instanceof Error && error.message.includes('ex_doctor_active_interval'))
      )
        throw new ConflictException('Conflicting appointment update');
      throw error;
    }
  }
  async create(
    actor: AuthenticatedUser,
    input: CreateAppointment,
    key: string,
  ): Promise<BookingReceipt> {
    if (actor.role !== 'patient') throw new ForbiddenException();
    const at = instant(input.scheduledAt);
    const digest = createHash('sha256')
      .update(
        JSON.stringify([
          input.doctorId,
          input.type,
          at.toISOString(),
          input.scanId ?? null,
          input.reason ?? null,
        ]),
      )
      .digest('hex');
    const result = await this.write(async (tx) => {
      await this.lockDoctor(tx, input.doctorId);
      await this.requireActivePatient(tx, actor);
      const now = new Date();
      await this.expireDue(tx, { doctorId: input.doctorId }, now);
      const existing = await tx.consultation.findUnique({
        where: { patientId_bookingKey: { patientId: actor.id, bookingKey: key } },
      });
      if (existing) {
        if (existing.requestDigest !== digest)
          throw new ConflictException('Idempotency key already used for a different request');
        return receipt(existing, true);
      }
      const p = await this.calendar.validate(tx, input.doctorId, input.type, at, now);
      if (input.scanId) {
        const scan = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM nail_scans WHERE id=${input.scanId}::uuid AND patient_id=${actor.id}::uuid AND deleted_at IS NULL FOR SHARE`;
        if (!scan.length) throw new NotFoundException('Scan not found');
      }
      const row = await tx.consultation.create({
        data: {
          patientId: actor.id,
          doctorId: input.doctorId,
          type: input.type,
          scheduledAt: at,
          scanId: input.scanId,
          reasonForVisit: input.reason,
          durationMin: p.sessionDurationMin,
          feeEgp: input.type === 'video' ? p.videoFeeEgp : p.clinicFeeEgp,
          status: 'pending_payment',
          holdExpiresAt: new Date(
            +now + this.config.get('BOOKING_HOLD_MINUTES', { infer: true }) * 60000,
          ),
          bookingKey: key,
          requestDigest: digest,
        },
      });
      await recordBookingEvent(tx, row.id, 'appointment.created', actor, {
        version: 0,
        status: row.status,
      });
      return receipt(row, false);
    });
    if (result.appointment.holdExpiresAt && result.appointment.status === 'pending_payment')
      this.expiry.schedule(result.appointment.id, result.appointment.holdExpiresAt);
    return result;
  }
  async detail(actor: AuthenticatedUser, id: string): Promise<AppointmentDetail> {
    return this.db.$transaction(async (tx) => {
      await this.expireDue(tx, { id, ...this.scope(actor) }, new Date());
      const row = await this.owned(tx, actor, id);
      let scanId: string | null = null;
      if (row.scanId) {
        const scope = await this.scans.scope(actor, row.scanId, tx);
        const scan = await tx.nailScan.findFirst({
          where: { AND: [scope, { id: row.scanId, deletedAt: null }] },
          select: { id: true },
        });
        scanId = scan?.id ?? null;
      }
      return {
        ...summary(row),
        scanId,
        reason: actor.role === 'patient' ? row.reasonForVisit : null,
        startedAt: row.startedAt,
        completedAt: row.completedAt,
        declineReason: row.declineReason,
        previousScheduledAt: row.previousScheduledAt,
        canceledAt: row.canceledAt,
        cancellationReason: row.cancellationReason,
      };
    });
  }
  async history(actor: AuthenticatedUser, q: AppointmentFilters): Promise<AppointmentPage> {
    const scope = this.scope(actor);
    return this.db.executeInTransaction(
      async (tx) => {
        const now = new Date();
        await this.expireDue(tx, scope, now);
        const where: Prisma.ConsultationWhereInput = { ...scope, type: q.type, status: q.status };
        if (q.timeframe === 'today') {
          const bounds = dayBounds(localDate(now, actor.timezone), actor.timezone);
          where.scheduledAt = { gte: new Date(bounds.start), lt: new Date(bounds.end) };
        } else if (q.timeframe === 'upcoming')
          where.AND = [{ scheduledAt: { gte: now } }, { status: { in: activeStatuses } }];
        else if (q.timeframe === 'past')
          where.OR = [{ scheduledAt: { lt: now } }, { status: { notIn: activeStatuses } }];
        const rows = await tx.consultation.findMany({
          where,
          select: fields,
          orderBy: [{ scheduledAt: q.timeframe === 'upcoming' ? 'asc' : 'desc' }, { id: 'asc' }],
          skip: (q.page - 1) * q.limit,
          take: q.limit,
        });
        return {
          items: rows.map(summary),
          page: q.page,
          limit: q.limit,
          total: await tx.consultation.count({ where }),
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
  private async current(
    tx: Prisma.TransactionClient,
    actor: AuthenticatedUser,
    id: string,
    version: number,
  ): Promise<Consultation> {
    const row = await this.owned(tx, actor, id);
    if (row.bookingVersion !== version)
      throw new ConflictException('Appointment changed; refresh details');
    canChange(row, new Date());
    return row;
  }
  async move(actor: AuthenticatedUser, id: string, input: MoveAppointment): Promise<MoveReceipt> {
    if (actor.role !== 'patient') throw new ForbiddenException();
    const dest = instant(input.newScheduledAt);
    return this.write(async (tx) => {
      const initial = await this.owned(tx, actor, id);
      await this.lockDoctor(tx, initial.doctorId);
      await this.requireActivePatient(tx, actor);
      const row = await this.current(tx, actor, id, input.version);
      if (+dest === +row.scheduledAt) throw new BadRequestException('Choose a different slot');
      if (row.type === 'chat') throw new ConflictException();
      const now = new Date();
      await this.expireDue(tx, { doctorId: row.doctorId }, now);
      await this.calendar.validate(tx, row.doctorId, row.type, dest, now, row);
      const changed = await tx.consultation.updateMany({
        where: { id, status: row.status, bookingVersion: input.version },
        data: {
          scheduledAt: dest,
          previousScheduledAt: row.scheduledAt,
          videoRoomExpiresAt: row.videoRoomSid ? now : undefined,
          bookingVersion: { increment: 1 },
        },
      });
      if (!changed.count) throw new ConflictException('Appointment changed');
      await recordBookingEvent(tx, id, 'appointment.rescheduled', actor, {
        version: input.version + 1,
        previousScheduledAt: row.scheduledAt.toISOString(),
        scheduledAt: dest.toISOString(),
        additionalFeeEgp: '0.00',
      });
      return {
        ...summary({ ...row, scheduledAt: dest, bookingVersion: input.version + 1 }),
        additionalFeeEgp: '0.00',
      };
    });
  }
  async cancel(
    actor: AuthenticatedUser,
    id: string,
    input: CancelAppointment,
  ): Promise<CancelReceipt> {
    return this.write(async (tx) => {
      const row = await this.current(tx, actor, id, input.version);
      const now = new Date();
      const window = cancellationWindow(row.scheduledAt, now);
      const changed = await tx.consultation.updateMany({
        where: { id, bookingVersion: input.version, status: row.status },
        data: {
          status: 'canceled',
          bookingVersion: { increment: 1 },
          canceledAt: now,
          cancellationReason: input.reason,
          videoRoomExpiresAt: row.videoRoomSid ? now : undefined,
        },
      });
      if (!changed.count) throw new ConflictException('Appointment changed');
      await recordBookingEvent(tx, id, 'appointment.cancelled', actor, {
        version: input.version + 1,
        previousStatus: row.status,
        cancellationWindow: window,
        cause: 'participant',
      });
      return {
        ...summary({ ...row, status: 'canceled', bookingVersion: input.version + 1 }),
        canceledAt: now,
        cancellationWindow: window,
      };
    });
  }
}
