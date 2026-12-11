import { createHash } from 'node:crypto';
import {
  ConflictException,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EnvConfig } from '../../common/config/env.validation';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { ConsultationsService } from './consultations.service';
import { VideoProviderPort } from './video-provider';
import { VideoCredentials } from './consultation.dto';
import { endTime, requireWindow } from './consultation-policy';
const digest = (s: string): string => createHash('sha256').update(s).digest('hex');
function journalId(key: string): string {
  const hex = digest(key).slice(0, 32);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
}

@Injectable()
export class VideoService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private sweeping = false;
  private readonly log = new Logger(VideoService.name);
  constructor(
    private readonly visits: ConsultationsService,
    private readonly provider: VideoProviderPort,
    private readonly config: ConfigService<EnvConfig, true>,
  ) {}
  async token(actor: AuthenticatedUser, id: string): Promise<VideoCredentials> {
    return this.visits.db.executeInTransaction(async (tx) => {
      const c = await this.visits.locked(tx, id, actor);
      await this.visits.eligible(tx, c);
      const now = new Date();
      requireWindow(c, now, true);
      const end = endTime(c);
      const seconds = Math.floor((+end - +now) / 1000);
      if (seconds < 1) throw new ConflictException('Room expired');
      if (c.videoRoomSid && c.videoRoomExpiresAt && c.videoRoomExpiresAt <= now)
        throw new ConflictException('Previous room closing');
      const name =
        c.videoRoomId ?? 'visit-' + digest(c.id + '/' + c.scheduledAt.toISOString()).slice(0, 40);
      const sid = await this.provider.ensure(name, seconds);
      const ttl = Math.min(seconds, this.config.get('VIDEO_TOKEN_TTL_SECONDS', { infer: true }));
      const credentials = await this.provider.issue(
        name,
        actor.role === 'doctor' ? 'doctor' : 'patient',
        ttl,
      );
      const expiresAt = new Date(Math.min(+end, +now + ttl * 1000));
      await tx.consultation.update({
        where: { id },
        data: { videoRoomId: name, videoRoomSid: sid, videoRoomExpiresAt: end },
      });
      await tx.videoAdmission.create({
        data: {
          digest: digest(credentials.token),
          consultationId: id,
          participantId: actor.id,
          roomSid: sid,
          expiresAt,
        },
      });
      if (c.videoRoomSid !== sid)
        await tx.auditLog.createMany({
          skipDuplicates: true,
          data: [
            {
              id: journalId('livekit-room:' + sid),
              action: 'consultation.ready',
              targetType: 'consultation',
              targetId: id,
              actorId: actor.id,
              actorRole: actor.role,
              metadata: { room: name },
            },
          ],
        });
      return { ...credentials, expiresAt };
    });
  }
  async admit(token: string): Promise<void> {
    if (!token || token.length > 8192) throw new UnauthorizedException();
    await this.visits.db.executeInTransaction(async (tx) => {
      const hash = digest(token);
      const ticket = await tx.videoAdmission.findUnique({ where: { digest: hash } });
      if (!ticket || ticket.expiresAt <= new Date()) throw new UnauthorizedException();
      const user = await tx.user.findFirst({
        where: {
          id: ticket.participantId,
          status: 'active',
          deletedAt: null,
          emailVerifiedAt: { not: null },
        },
        select: { id: true, role: true },
      });
      if (!user) throw new UnauthorizedException();
      const c = await this.visits.locked(tx, ticket.consultationId, user);
      requireWindow(c, new Date(), true);
      await this.visits.eligible(tx, c);
      if (
        c.videoRoomSid !== ticket.roomSid ||
        !c.videoRoomExpiresAt ||
        c.videoRoomExpiresAt <= new Date()
      )
        throw new UnauthorizedException();
      const n = await tx.videoAdmission.deleteMany({
        where: { digest: hash, expiresAt: { gt: new Date() } },
      });
      if (n.count !== 1) throw new UnauthorizedException();
    });
  }
  async webhook(raw: Buffer, auth: string): Promise<void> {
    const e = await this.provider.verify(raw, auth);
    if (
      !['room_started', 'room_finished', 'participant_joined', 'participant_left'].includes(e.event)
    )
      return;
    if (e.event.startsWith('participant_') && e.identity !== 'patient' && e.identity !== 'doctor')
      return;
    // Retain room-instance provenance after closure so delayed attendance events remain attributable.
    const mapping = await this.visits.db.auditLog.findFirst({
      where: {
        id: journalId('livekit-room:' + e.sid),
        action: 'consultation.ready',
        metadata: { path: ['room'], equals: e.name },
      },
      select: { targetId: true },
    });
    if (!mapping?.targetId) return;
    await this.visits.db.auditLog.createMany({
      skipDuplicates: true,
      data: [
        {
          id: journalId('livekit-event:' + e.id),
          targetType: 'consultation',
          targetId: mapping.targetId,
          action: 'video.' + e.event,
          metadata: {
            occurredAt: new Date(e.at * 1000).toISOString(),
            participant: e.identity ?? null,
          },
        },
      ],
    });
  }
  async closeDue(): Promise<void> {
    const db = this.visits.db,
      now = new Date();
    await db.videoAdmission.deleteMany({ where: { expiresAt: { lte: now } } });
    const due = await db.consultation.findMany({
      where: { videoRoomExpiresAt: { lte: now } },
      take: 50,
      orderBy: { videoRoomExpiresAt: 'asc' },
      select: { id: true },
    });
    for (const { id } of due) {
      try {
        await db.executeInTransaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM consultations WHERE id=${id}::uuid FOR UPDATE`;
          const row = await tx.consultation.findUnique({ where: { id } });
          if (!row?.videoRoomId || !row.videoRoomExpiresAt || row.videoRoomExpiresAt > new Date())
            return;
          await this.provider.close(row.videoRoomId);
          await tx.videoAdmission.deleteMany({ where: { consultationId: id } });
          await tx.consultation.update({
            where: { id },
            data: { videoRoomId: null, videoRoomSid: null, videoRoomExpiresAt: null },
          });
        });
      } catch {
        this.log.warn('Room closure pending retry');
      }
    }
  }
  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      if (this.sweeping) return;
      this.sweeping = true;
      void this.closeDue()
        .catch(() => this.log.warn('Room recovery interrupted'))
        .finally(() => {
          this.sweeping = false;
        });
    }, 5000);
    this.timer.unref();
  }
  onModuleDestroy(): void {
    clearInterval(this.timer);
  }
}
