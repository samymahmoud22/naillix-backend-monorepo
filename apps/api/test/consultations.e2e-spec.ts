import { randomUUID, createHash } from 'node:crypto';
import type { Server } from 'node:http';
import { INestApplication, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { ConsultationStatus, UserRole } from '@prisma/client';
import { AccessToken } from 'livekit-server-sdk';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TokenSessionService } from '../src/modules/auth/token-session.service';
import {
  LiveKitProvider,
  VideoProviderPort,
  Participant,
  RoomEvent,
} from '../src/modules/consultations/video-provider';
import { VideoService } from '../src/modules/consultations/video.service';
import { verifiedTestPayment } from './consultation-fixtures';
const key = 'synthetic',
  secret = 'test'.repeat(12),
  clinical = {
    impression: 'monitor',
    followUpInterval: 'one_week',
    notesForPatient: 'Synthetic private follow-up',
  };
class TestRooms extends VideoProviderPort {
  readonly rooms = new Map<string, string>();
  down = false;
  issued = 0;
  private nextRoom = 0;
  private readonly verifier = new LiveKitProvider(
    new ConfigService({
      LIVEKIT_API_KEY: key,
      LIVEKIT_API_SECRET: secret,
      LIVEKIT_API_URL: 'http://localhost',
      LIVEKIT_WS_URL: 'ws://localhost',
      VIDEO_PROVIDER: 'livekit',
    }),
  );
  ensure(name: string): Promise<string> {
    if (this.down) throw new ServiceUnavailableException();
    if (!this.rooms.has(name)) this.rooms.set(name, 'RM_' + ++this.nextRoom);
    return Promise.resolve(this.rooms.get(name)!);
  }
  issue(name: string, identity: Participant): Promise<{ url: string; token: string }> {
    return Promise.resolve({
      url: 'ws://synthetic.test',
      token: name + '.' + identity + '.' + ++this.issued,
    });
  }
  close(name: string): Promise<void> {
    this.rooms.delete(name);
    return Promise.resolve();
  }
  verify(raw: Buffer, auth: string): Promise<RoomEvent> {
    return this.verifier.verify(raw, auth);
  }
}
type Person = { id: string; token: string };
describe('Paid consultation care and private rooms', () => {
  let app: INestApplication,
    server: Server,
    db: PrismaService,
    doc: Person,
    patient: Person,
    other: Person,
    outsider: Person,
    admin: Person,
    planId: string;
  const people: Person[] = [],
    provider = new TestRooms();
  let visitNumber = 0;
  async function actor(role: UserRole): Promise<Person> {
    const u = await db.user.create({
      data: {
        role,
        fullName: 'Synthetic',
        email: randomUUID() + '@naillix.test',
        emailVerifiedAt: new Date(),
      },
    });
    const p = {
      id: u.id,
      token: (await app.get(TokenSessionService).createSessionAndTokens(u, false, {})).accessToken,
    };
    people.push(p);
    return p;
  }
  beforeAll(async () => {
    if (new URL(process.env.TEST_DATABASE_URL ?? '').pathname !== '/naillix_test')
      throw Error('Test database required');
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(VideoProviderPort)
      .useValue(provider)
      .compile();
    app = mod.createNestApplication({ bufferLogs: true });
    configureApp(app);
    await app.init();
    db = app.get(PrismaService);
    server = app.getHttpServer() as Server;
    doc = await actor('doctor');
    patient = await actor('patient');
    other = await actor('patient');
    outsider = await actor('doctor');
    admin = await actor('admin');
    const plan = await db.plan.create({
      data: {
        code: 'naillix_pro_' + randomUUID().slice(0, 8),
        nameAr: 'Synthetic',
        nameEn: 'Synthetic',
        targetRole: 'doctor',
        billingInterval: 'monthly',
        priceEgp: 1,
      },
    });
    planId = plan.id;
    for (const d of [doc, outsider]) {
      await db.doctorProfile.create({
        data: { userId: d.id, specialty: 'Synthetic', verificationStatus: 'verified' },
      });
      await db.subscription.create({
        data: {
          userId: d.id,
          planCode: plan.code,
          planId,
          status: 'active',
          currentPeriodStart: new Date(Date.now() - 60000),
          currentPeriodEnd: new Date(Date.now() + 3600000),
        },
      });
    }
  });
  afterAll(async () => {
    if (db) {
      const ids = people.map((p) => p.id);
      const rows = await db.consultation.findMany({
        where: { doctorId: { in: ids } },
        select: { id: true },
      });
      await db.auditLog.deleteMany({ where: { targetId: { in: rows.map((r) => r.id) } } });
      await db.payment.deleteMany({ where: { userId: { in: ids } } });
      await db.consultation.deleteMany({ where: { doctorId: { in: ids } } });
      await db.subscription.deleteMany({ where: { userId: { in: ids } } });
      if (planId) await db.plan.delete({ where: { id: planId } });
      await db.user.deleteMany({ where: { id: { in: ids } } });
    }
    await app?.close();
  });
  async function visit(
    status: ConsultationStatus,
    type: 'clinic' | 'video' = 'clinic',
    paid = true,
    minutes = 0,
  ): Promise<string> {
    // Only one currently active appointment is needed per scenario. Historical fixtures are terminal.
    const c = await db.consultation.create({
      data: {
        patientId: patient.id,
        doctorId: doc.id,
        type,
        status,
        scheduledAt: new Date(Date.now() + minutes * 60000 - 1000 - visitNumber++),
        feeEgp: '210.55',
        durationMin: 15,
      },
    });
    if (paid) await verifiedTestPayment(db, c.id);
    return c.id;
  }
  const post = (id: string, path: string, actor: Person, body: object = {}): request.Test =>
    request(server)
      .post('/api/v1/consultations/' + id + '/' + path)
      .set('Authorization', 'Bearer ' + actor.token)
      .send(body);
  const get = (id: string, path: string, actor: Person): request.Test =>
    request(server)
      .get('/api/v1/consultations/' + id + '/' + path)
      .set('Authorization', 'Bearer ' + actor.token);
  const admit = (token: string): request.Test =>
    request(server)
      .post('/api/v1/video/admit')
      .set('Authorization', 'Bearer ' + token);
  it('accepts one competing decision and preserves the decline reason', async () => {
    const id = await visit('pending', 'clinic', true, 140);
    const results = await Promise.all([
      post(id, 'accept', doc),
      post(id, 'decline', doc, { reason: 'Synthetic reason' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const second = await visit('pending', 'clinic', true, 180);
    await post(second, 'decline', doc, { reason: 'Synthetic reason' }).expect(200);
    expect(await db.consultation.findUnique({ where: { id: second } })).toMatchObject({
      declineReason: 'Synthetic reason',
      status: 'declined',
    });
  });
  it('blocks unpaid, expired, cancelled and client-forged operations', async () => {
    for (const status of ['pending_payment', 'canceled', 'declined', 'completed'] as const) {
      const id = await visit(status, 'video', false, 300);
      await post(id, 'start', doc).expect(403);
      await post(id, 'video-token', patient).expect(403);
    }
    const id = await visit('scheduled', 'clinic', false, 250);
    await post(id, 'notes', doc, clinical).expect(403);
    await post(id, 'accept', doc, { paid: true }).expect(400);
    const expired = await visit('canceled', 'video', true);
    await post(expired, 'start', doc).expect(409);
    await post(expired, 'video-token', patient).expect(409);
  });
  it('starts and completes a clinic visit once, retains final notes and audits reads', async () => {
    const id = await visit('pending');
    await post(id, 'accept', doc).expect(200);
    await post(id, 'video-token', patient).expect(409);
    await post(id, 'notes', doc, clinical).expect(409);
    await post(id, 'rating', patient, { rating: 4 }).expect(409);
    await post(id, 'start', outsider).expect(404);
    await post(id, 'start', patient).expect(403);
    await post(id, 'start', doc).expect(200);
    await post(id, 'start', doc).expect(409);
    await post(id, 'notes', outsider, clinical).expect(404);
    await post(id, 'notes', doc, { ...clinical, doctorId: outsider.id }).expect(400);
    const results = await Promise.all([
      post(id, 'notes', doc, clinical),
      post(id, 'notes', doc, clinical),
    ]);
    expect(results.map((x) => x.status).sort()).toEqual([200, 409]);
    expect(provider.rooms.size).toBe(0);
    expect((await get(id, 'notes', patient).expect(200)).body).toMatchObject(clinical);
    await get(id, 'notes', doc).expect(200);
    await get(id, 'notes', outsider).expect(404);
    await get(id, 'notes', other).expect(404);
    await get(id, 'notes', admin).expect(403);
    const logs = await db.auditLog.findMany({ where: { targetId: id } });
    expect(logs.filter((l) => l.action === 'consultation.completed')).toHaveLength(1);
    expect(logs.filter((l) => l.action === 'consultation.notes_read')).toHaveLength(2);
    expect(JSON.stringify(logs)).not.toContain(clinical.notesForPatient);
  });
  it('recalculates the aggregate for concurrent patient ratings and rejects duplicates', async () => {
    const a = await visit('completed'),
      b = await visit('completed');
    await post(a, 'rating', other, { rating: 4 }).expect(404);
    await post(a, 'rating', patient, { rating: 6 }).expect(400);
    await post(a, 'rating', doc, { rating: 5 }).expect(403);
    const res = await Promise.all([
      post(a, 'rating', patient, { rating: 3 }),
      post(b, 'rating', patient, { rating: 5 }),
      post(a, 'rating', patient, { rating: 3 }),
    ]);
    expect(res.map((x) => x.status).sort()).toEqual([200, 200, 409]);
    expect(
      (
        await db.doctorProfile.findUniqueOrThrow({ where: { userId: doc.id } })
      ).ratingAvg.toString(),
    ).toBe('4');
    await get(a, 'rating', doc).expect(200);
    await get(a, 'rating', other).expect(404);
  });
  it('binds credentials to one room, denies reuse and closes rooms on completion', async () => {
    const id = await visit('scheduled', 'video');
    await post(id, 'video-token', admin).expect(403);
    await post(id, 'video-token', other).expect(404);
    await post(id, 'video-token', patient, { room: 'unrelated' }).expect(400);
    const [a, b] = await Promise.all([
      post(id, 'video-token', patient).expect(200),
      post(id, 'video-token', doc).expect(200),
    ]);
    expect(provider.rooms.size).toBe(1);
    const first = (a.body as { token: string }).token;
    const both = await Promise.all([admit(first), admit(first)]);
    expect(both.map((x) => x.status).sort()).toEqual([204, 401]);
    const second = (b.body as { token: string }).token;
    const hash = createHash('sha256').update(second).digest('hex');
    const valid = await db.videoAdmission.findUniqueOrThrow({ where: { digest: hash } });
    await db.videoAdmission.update({
      where: { digest: hash },
      data: { roomSid: 'other-instance' },
    });
    await admit(second).expect(401);
    await db.videoAdmission.update({
      where: { digest: hash },
      data: { roomSid: valid.roomSid, expiresAt: new Date(0) },
    });
    await admit(second).expect(401);
    const fresh = ((await post(id, 'video-token', patient)).body as { token: string }).token;
    await post(id, 'start', doc).expect(200);
    await post(id, 'notes', doc, clinical).expect(200);
    await admit(fresh).expect(409);
    await app.get(VideoService).closeDue();
    expect(provider.rooms.size).toBe(0);
  });
  it('rejects missing Pro entitlement, an early join and provider failure', async () => {
    const early = await visit('scheduled', 'video', true, 60);
    await post(early, 'video-token', patient).expect(409);
    const id = await visit('scheduled', 'video');
    await db.subscription.updateMany({ where: { userId: doc.id }, data: { status: 'expired' } });
    try {
      await post(id, 'video-token', patient).expect(403);
      await post(id, 'start', doc).expect(403);
    } finally {
      await db.subscription.updateMany({ where: { userId: doc.id }, data: { status: 'active' } });
    }
    provider.down = true;
    try {
      await post(id, 'video-token', patient).expect(503);
    } finally {
      provider.down = false;
    }
    expect(await db.videoAdmission.count({ where: { consultationId: id } })).toBe(0);
    await db.consultation.update({ where: { id }, data: { status: 'canceled' } });
  });
  it('checks signed bodies, deduplicates events, ignores wrong rooms and keeps late disconnects observational', async () => {
    const id = await visit('scheduled', 'video');
    await post(id, 'video-token', patient).expect(200);
    const c = await db.consultation.findUniqueOrThrow({ where: { id } });
    const now = Math.floor(Date.now() / 1000);
    function body(event: string, t: number, sid = c.videoRoomSid): string {
      return JSON.stringify({
        id: randomUUID(),
        createdAt: String(t),
        event,
        room: { sid, name: c.videoRoomId },
        participant: { identity: 'patient' },
      });
    }
    const send = (raw: string, auth: string): request.Test =>
      request(server)
        .post('/api/v1/video/webhook')
        .set('Content-Type', 'application/webhook+json')
        .set('Authorization', auth)
        .send(raw);
    async function sign(raw: string): Promise<string> {
      const token = new AccessToken(key, secret, { ttl: 60 });
      token.sha256 = createHash('sha256').update(raw).digest('base64');
      return token.toJwt();
    }
    const left = body('participant_left', now);
    const signed = await sign(left);
    await send(left, 'bad').expect(401);
    await send(left + ' ', signed).expect(401);
    await send(left, signed).expect(204);
    await send(left, signed).expect(204);
    const wrong = body('participant_joined', now, 'RM_wrong');
    await send(wrong, await sign(wrong)).expect(204);
    // A delayed event still belongs to this instance after clinical completion and provider cleanup.
    await post(id, 'start', doc).expect(200);
    await post(id, 'notes', doc, clinical).expect(200);
    await app.get(VideoService).closeDue();
    const joined = body('participant_joined', now - 8);
    await send(joined, await sign(joined)).expect(204);
    const history = (await get(id, 'attendance', patient).expect(200)).body as { event: string }[];
    expect(history.map((e) => e.event)).toEqual([
      'video.participant_joined',
      'video.participant_left',
    ]);
    expect((await db.consultation.findUniqueOrThrow({ where: { id } })).status).toBe('completed');
    await get(id, 'attendance', outsider).expect(404);
  });
});
