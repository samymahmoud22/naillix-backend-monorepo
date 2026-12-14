import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Consultation, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import {
  AuthorizationPolicyService,
  PermissionAction,
} from '../../common/policies/authorization-policy.service';
import { DoctorsService } from '../doctors/doctors.service';
import { ClinicalNotes, NotesView, RatingInput, RatingView, VisitState } from './consultation.dto';
import { FinancialLedger } from '../settlements/financial-ledger';
import { endTime, requirePayment, requirePending, requireWindow } from './consultation-policy';
export type VisitActor = Pick<AuthenticatedUser, 'id' | 'role'>;
type Tx = Prisma.TransactionClient;
export async function journal(
  tx: Tx,
  id: string,
  actor: VisitActor,
  action: string,
): Promise<void> {
  await tx.auditLog.create({
    data: {
      targetType: 'consultation',
      targetId: id,
      actorRole: actor.role,
      actorId: actor.id,
      action,
    },
  });
}
function state(c: Consultation): VisitState {
  return {
    id: c.id,
    status: c.status,
    version: c.bookingVersion,
    startedAt: c.startedAt,
    completedAt: c.completedAt,
  };
}

@Injectable()
export class ConsultationsService {
  constructor(
    readonly db: PrismaService,
    private ledger: FinancialLedger,
    private readonly doctors: DoctorsService,
    private readonly policy: AuthorizationPolicyService,
  ) {}
  async owned(tx: Tx, id: string, actor: VisitActor): Promise<Consultation> {
    if (actor.role !== 'doctor' && actor.role !== 'patient') throw new ForbiddenException();
    const row = await tx.consultation.findFirst({
      where: {
        id,
        ...(actor.role === 'patient' ? { patientId: actor.id } : { doctorId: actor.id }),
      },
    });
    if (!row) throw new NotFoundException('Consultation not found');
    return row;
  }
  async locked(tx: Tx, id: string, actor: VisitActor): Promise<Consultation> {
    const own = await this.owned(tx, id, actor);
    await tx.$queryRaw`SELECT id FROM users WHERE id=${own.doctorId}::uuid FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM consultations WHERE id=${id}::uuid FOR UPDATE`;
    return this.owned(tx, id, actor);
  }
  async eligible(tx: Tx, c: Consultation): Promise<void> {
    await tx.$queryRaw`SELECT user_id FROM doctor_profiles WHERE user_id=${c.doctorId}::uuid FOR SHARE`;
    await tx.$queryRaw`SELECT id FROM subscriptions WHERE user_id=${c.doctorId}::uuid FOR SHARE`;
    if (
      !(await tx.doctorProfile.findFirst({
        where: {
          AND: [{ userId: c.doctorId }, this.doctors.buildEligibleDoctorWhere({}, new Date())],
        },
        select: { userId: true },
      }))
    )
      throw new ForbiddenException('Eligible doctor required');
    await requirePayment(tx, c.id);
  }
  async change(
    actor: AuthenticatedUser,
    id: string,
    action: 'accept' | 'decline' | 'start' | 'complete',
    data?: ClinicalNotes | string,
  ): Promise<VisitState> {
    this.policy.assertPermission(actor, PermissionAction.CONSULTATION_PARTICIPATE);
    if (actor.role !== 'doctor') throw new ForbiddenException();
    return this.db.executeInTransaction(async (tx) => {
      const c = await this.locked(tx, id, actor);
      await this.eligible(tx, c);
      const now = new Date();
      const update: Prisma.ConsultationUpdateInput = { bookingVersion: { increment: 1 } };
      const events: string[] = [];
      switch (action) {
        case 'accept':
          requirePending(c);
          if (endTime(c) <= now) throw new ConflictException('Consultation has elapsed');
          update.status = 'scheduled';
          events.push('consultation.scheduled');
          break;
        case 'decline':
          requirePending(c);
          if (typeof data !== 'string') throw new ConflictException();
          update.status = 'declined';
          update.declineReason = data;
          events.push('consultation.declined');
          break;
        case 'start':
          requireWindow(c, now, false);
          if (c.startedAt) throw new ConflictException('Already started');
          update.startedAt = now;
          events.push('consultation.started');
          break;
        case 'complete':
          if (
            c.status !== 'scheduled' ||
            !c.startedAt ||
            c.completedAt ||
            c.type === 'chat' ||
            !data ||
            typeof data === 'string'
          )
            throw new ConflictException('Started consultation required');
          await tx.consultationNote.create({
            data: {
              consultationId: id,
              doctorId: actor.id,
              impression: data.impression,
              followUpInterval: data.followUpInterval,
              notesForPatient: data.notesForPatient,
            },
          });
          update.completedAt = now;
          update.status = 'completed';
          if (c.videoRoomSid) update.videoRoomExpiresAt = now;
          events.push(
            'consultation.completed',
            'consultation.notes_available',
            'consultation.rating_requested',
          );
          break;
      }
      const row = await tx.consultation.update({ where: { id }, data: update });
      if (action === 'complete') await this.ledger.accrue(tx, row);
      for (const event of events) await journal(tx, id, actor, event);
      return state(row);
    });
  }
  async notes(actor: AuthenticatedUser, id: string): Promise<NotesView> {
    return this.db.$transaction(async (tx) => {
      const c = await this.owned(tx, id, actor);
      if (actor.role === 'doctor') await this.eligible(tx, c);
      if (c.status !== 'completed') throw new NotFoundException('Final notes not available');
      const notes = await tx.consultationNote.findFirst({
        where: { consultationId: id, doctorId: c.doctorId },
        select: {
          impression: true,
          followUpInterval: true,
          notesForPatient: true,
          createdAt: true,
        },
      });
      if (!notes) throw new NotFoundException('Notes not available');
      await journal(tx, id, actor, 'consultation.notes_read');
      return notes;
    });
  }
  async rate(actor: AuthenticatedUser, id: string, body: RatingInput): Promise<RatingView> {
    if (actor.role !== 'patient') throw new ForbiddenException();
    return this.db.executeInTransaction(async (tx) => {
      const c = await this.locked(tx, id, actor);
      if (c.status !== 'completed' || c.type === 'chat')
        throw new ConflictException('Completed consultation required');
      await requirePayment(tx, id);
      await tx.$queryRaw`SELECT user_id FROM doctor_profiles WHERE user_id=${c.doctorId}::uuid FOR UPDATE`;
      if (
        await tx.consultationRating.findUnique({
          where: { consultationId: id },
          select: { id: true },
        })
      )
        throw new ConflictException('Already rated');
      const row = await tx.consultationRating.create({
        data: {
          consultationId: id,
          patientId: actor.id,
          doctorId: c.doctorId,
          rating: body.rating,
          comment: body.comment,
        },
        select: { rating: true, comment: true, createdAt: true },
      });
      const stats = await tx.consultationRating.aggregate({
        where: { doctorId: c.doctorId },
        _count: true,
        _avg: { rating: true },
      });
      await tx.doctorProfile.update({
        where: { userId: c.doctorId },
        data: { ratingCount: stats._count, ratingAvg: stats._avg.rating! },
      });
      await journal(tx, id, actor, 'consultation.rated');
      return row;
    });
  }
  async rating(actor: AuthenticatedUser, id: string): Promise<RatingView> {
    await this.owned(this.db, id, actor);
    const rating = await this.db.consultationRating.findUnique({
      where: { consultationId: id },
      select: { rating: true, comment: true, createdAt: true },
    });
    if (!rating) throw new NotFoundException('Rating not available');
    return rating;
  }
}
