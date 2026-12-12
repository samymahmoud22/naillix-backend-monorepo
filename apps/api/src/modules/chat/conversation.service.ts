import { ThreadId, ThreadPage, ThreadSummary } from './chat-response.dto';
import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { EnvConfig } from '../../common/config/env.validation';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import {
  AuthorizationPolicyService,
  PermissionAction,
} from '../../common/policies/authorization-policy.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { verifiedPayment } from '../consultations/consultation-policy';
import { listInput, parse, uuid } from './chat.contract';
export type Visit = { id: string; patientId: string; doctorId: string };

@Injectable()
export class ConversationService {
  constructor(
    private db: PrismaService,
    private cfg: ConfigService<EnvConfig, true>,
    private policy: AuthorizationPolicyService,
  ) {}
  private eligible(actor: AuthenticatedUser, match: Prisma.Sql): Prisma.Sql {
    this.policy.assertPermission(actor, PermissionAction.CONSULTATION_PARTICIPATE);
    const field = actor.role === 'doctor' ? Prisma.sql`c.doctor_id` : Prisma.sql`c.patient_id`;
    const minutes = this.cfg.get('CHAT_FOLLOWUP_MINUTES', { infer: true });
    return Prisma.sql`SELECT c.id,c.patient_id AS "patientId",c.doctor_id AS "doctorId" FROM consultations c
 JOIN users patient ON patient.id=c.patient_id AND patient.role='patient'
 JOIN users doctor ON doctor.id=c.doctor_id AND doctor.role='doctor'
 JOIN doctor_profiles dp ON dp.user_id=c.doctor_id AND dp.verification_status='verified'
 WHERE ${field}=${actor.id}::uuid AND ${match}
 AND patient.status='active' AND patient.deleted_at IS NULL AND patient.email_verified_at IS NOT NULL
 AND doctor.status='active' AND doctor.deleted_at IS NULL AND doctor.email_verified_at IS NOT NULL
 AND EXISTS(SELECT 1 FROM subscriptions s WHERE s.user_id=c.doctor_id AND starts_with(s.plan_code,'naillix_pro')
 AND s.status IN ('active','canceled') AND s.current_period_start<=now() AND s.current_period_end>now())
 AND EXISTS(SELECT 1 FROM payments p WHERE ${verifiedPayment})
 AND ((c.status='scheduled' AND c.scheduled_at<=now() AND c.scheduled_at+c.duration_min*interval '1 minute'>now())
 OR (c.status='completed' AND c.completed_at<=now() AND c.completed_at+${minutes}*interval '1 minute'>now()))`;
  }
  async open(actor: AuthenticatedUser, id: string): Promise<ThreadId> {
    return this.db.$transaction(async (tx) => {
      const [c] = await tx.$queryRaw<Visit[]>(this.eligible(actor, Prisma.sql`c.id=${id}::uuid`));
      if (!c) throw new NotFoundException();
      const pair = { patientId: c.patientId, doctorId: c.doctorId };
      const result = await tx.conversation.upsert({
        where: { patientId_doctorId: pair },
        create: pair,
        update: { updatedAt: new Date() },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          actorRole: actor.role,
          action: 'chat.open',
          targetType: 'conversation',
          targetId: result.id,
        },
      });
      return result;
    });
  }
  async require(
    actor: AuthenticatedUser,
    id: string,
    tx: Prisma.TransactionClient = this.db,
  ): Promise<Visit> {
    const [visit] = await tx.$queryRaw<Visit[]>(
      Prisma.sql`${this.eligible(actor, Prisma.sql`EXISTS(SELECT 1 FROM conversations t WHERE t.id=${id}::uuid AND t.patient_id=c.patient_id AND t.doctor_id=c.doctor_id)`)} ORDER BY c.scheduled_at DESC,c.id LIMIT 1`,
    );
    if (!visit) throw new NotFoundException();
    return visit;
  }
  async list(
    actor: AuthenticatedUser,
    q: z.output<typeof listInput>,
    id?: string,
  ): Promise<ThreadPage> {
    const doctor = actor.role === 'doctor',
      cursor = q.cursor
        ? parse(z.tuple([z.string().datetime(), uuid]), decode(q.cursor))
        : undefined;
    const fav = doctor ? Prisma.sql`t.is_favorite_doctor` : Prisma.sql`t.is_favorite_patient`;
    const activity = Prisma.sql`date_trunc('milliseconds',coalesce(t.last_message_at,t.created_at))`;
    const rows = await this.db.$queryRaw<
      ThreadSummary[]
    >`SELECT t.id,peer.id AS "peerId",peer.full_name AS "peerName", ${fav} AS favorite,u.n AS unread,
 left(m.body,120) AS preview,coalesce(starts_with(m.attachment_url,'chat/'),false) AS "hasImage",t.last_sequence AS "lastSequence",${activity} AS activity
 FROM conversations t JOIN users peer ON peer.id=${doctor ? Prisma.sql`t.patient_id` : Prisma.sql`t.doctor_id`}
 LEFT JOIN LATERAL(SELECT body,attachment_url FROM messages WHERE conversation_id=t.id ORDER BY sequence DESC LIMIT 1)m ON true
 CROSS JOIN LATERAL(SELECT count(*)::int AS n FROM messages WHERE conversation_id=t.id AND sender_id<>${actor.id}::uuid AND NOT is_read)u
 WHERE ${doctor ? Prisma.sql`t.doctor_id` : Prisma.sql`t.patient_id`}=${actor.id}::uuid AND EXISTS(${this.eligible(actor, Prisma.sql`c.patient_id=t.patient_id AND c.doctor_id=t.doctor_id`)})
 AND ${id ? Prisma.sql`t.id=${id}::uuid` : Prisma.sql`true`} AND strpos(lower(peer.full_name),lower(${q.q}))>0
 AND ${q.filter === 'unread' ? Prisma.sql`u.n>0` : q.filter === 'favorites' ? fav : Prisma.sql`true`}
 AND ${cursor ? Prisma.sql`(${activity},t.id)<(${new Date(cursor[0])}::timestamptz,${cursor[1]}::uuid)` : Prisma.sql`true`}
 ORDER BY ${activity} DESC,t.id DESC LIMIT ${q.limit + 1}`;
    const items = rows.slice(0, q.limit),
      last = items.at(-1);
    return {
      items,
      nextCursor:
        rows.length > q.limit && last
          ? Buffer.from(JSON.stringify([last.activity, last.id])).toString('base64url')
          : null,
    };
  }
  async detail(actor: AuthenticatedUser, id: string): Promise<ThreadSummary> {
    const { items } = await this.list(actor, parse(listInput, {}), id);
    if (!items[0]) throw new NotFoundException();
    return items[0];
  }
  async favorite(actor: AuthenticatedUser, id: string, value: boolean): Promise<ThreadId> {
    await this.require(actor, id);
    return this.db.conversation.update({
      where: { id },
      data: actor.role === 'doctor' ? { isFavoriteDoctor: value } : { isFavoritePatient: value },
      select: { id: true },
    });
  }
}
function decode(value: string): unknown {
  try {
    return JSON.parse(Buffer.from(value, 'base64url').toString());
  } catch {
    return null;
  }
}
