import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { validateEnv } from '../src/common/config/env.validation';
import { Test } from '@nestjs/testing';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import sharp from 'sharp';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { StorageService } from '../src/common/storage/storage.service';
import { ChatTransport } from '../src/modules/chat/chat-transport';
import { chatFixture, chatIsolation } from './chat-fixture';
type WireMessage = { id: string; sequence: number; body: string; isRead: boolean };
type Reply = {
  ok: boolean;
  status?: number;
  data: { message: WireMessage; replay: boolean; changed: number };
};
const delay = (n: number): Promise<void> => new Promise<void>((r) => setTimeout(r, n));
function incoming(socket: Socket, event: string): Promise<WireMessage> {
  return new Promise<WireMessage>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, receive);
      reject(Error('Missing ' + event));
    }, 2000);
    function receive(m: WireMessage): void {
      clearTimeout(timer);
      resolve(m);
    }
    socket.once(event, receive);
  });
}
describe('Private chat across two listening Nest servers', () => {
  let a: INestApplication,
    b: INestApplication,
    f: Awaited<ReturnType<typeof chatFixture>>,
    id: string;
  let patient: Socket, doctor: Socket, outsider: Socket;
  const sockets: Socket[] = [],
    keys: string[] = [],
    prefix = 'suite-' + randomUUID();
  const base = '/api/v1/conversations';
  const room = (): { conversationId: string } => ({ conversationId: id });
  async function start(): Promise<INestApplication> {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ConfigService)
      .useValue(
        new ConfigService(
          validateEnv({ ...process.env, CHAT_CHANNEL_PREFIX: prefix, CHAT_DOWNLOAD_SECONDS: '1' }),
        ),
      )
      .compile();
    const app = module.createNestApplication({ bufferLogs: true });
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    return app;
  }
  async function connect(app: INestApplication, token: string): Promise<Socket> {
    const url = await app.getUrl();
    const s = io(url + '/chat', {
      auth: { token },
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      autoConnect: false,
    });
    sockets.push(s);
    await new Promise<void>((resolve, reject) => {
      s.once('connect', resolve);
      s.once('connect_error', reject);
      s.connect();
    });
    return s;
  }
  function emit(s: Socket, event: string, data: unknown): Promise<Reply> {
    return s.timeout(2000).emitWithAck(event, data) as Promise<Reply>;
  }
  function send(s: Socket, body: string, key = randomUUID()): Promise<Reply> {
    return emit(s, 'message:send', { ...room(), body, clientMessageId: key });
  }
  function get(path: string, token: string): request.Test {
    return request(a.getHttpServer() as Server)
      .get(base + path)
      .set('Authorization', 'Bearer ' + token);
  }
  beforeAll(async () => {
    chatIsolation();
    a = await start();
    b = await start();
    f = await chatFixture(a);
    const open = (): request.Test =>
      request(a.getHttpServer() as Server)
        .post(base)
        .set('Authorization', 'Bearer ' + f.patient.token)
        .send({ consultationId: f.visit.id })
        .expect(201);
    const [one, two] = await Promise.all([open(), open()]);
    id = (one.body as { id: string }).id;
    expect(two.body).toEqual({ id });
  });
  afterAll(async () => {
    sockets.forEach((s) => s.disconnect());
    if (a) for (const key of keys) await a.get(StorageService).deleteObject(key);
    await f?.cleanup();
    await b?.close();
    await a?.close();
  });
  it('rejects invalid, expired and suspended credentials at handshake', async () => {
    await expect(connect(a, 'invalid')).rejects.toThrow();
    const payload = a.get(JwtService).decode<Record<string, unknown>>(f.patient.token);
    const expired = await a
      .get(JwtService)
      .signAsync(
        { ...payload, exp: Math.floor(Date.now() / 1000) - 1 },
        { secret: process.env.JWT_ACCESS_SECRET },
      );
    await expect(connect(a, expired)).rejects.toThrow();
    await f.db.user.update({ where: { id: f.outsider.actor.id }, data: { status: 'suspended' } });
    try {
      await expect(connect(a, f.outsider.token)).rejects.toThrow();
    } finally {
      await f.db.user.update({ where: { id: f.outsider.actor.id }, data: { status: 'active' } });
    }
  });
  it('exchanges real messages both ways, synchronizes receipts and reconnects without leaking to the third client', async () => {
    patient = await connect(a, f.patient.token);
    doctor = await connect(b, f.doctor.token);
    outsider = await connect(b, f.outsider.token);
    const leak: unknown[] = [];
    outsider.onAny((event: string) => leak.push(event));
    expect((await emit(patient, 'conversation:join', room())).ok).toBe(true);
    expect((await emit(doctor, 'conversation:join', room())).ok).toBe(true);
    expect((await emit(outsider, 'conversation:join', room())).ok).toBe(false);
    expect((await emit(outsider, 'message:read', { ...room(), messageId: randomUUID() })).ok).toBe(
      false,
    );
    const key = randomUUID(),
      received = incoming(doctor, 'message:created');
    const first = await send(patient, 'Synthetic one', key);
    expect(first.ok).toBe(true);
    expect(await received).toMatchObject({
      id: first.data.message.id,
      sequence: 1,
      body: 'Synthetic one',
    });
    expect((await send(patient, 'Synthetic one', key)).data.replay).toBe(true);
    expect((await send(patient, 'Synthetic change', key)).status).toBe(409);
    expect((await get('/' + id, f.doctor.token).expect(200)).body).toMatchObject({ unread: 1 });
    const delivered = incoming(patient, 'message:delivered');
    expect(
      (await emit(doctor, 'message:delivered', { ...room(), messageId: first.data.message.id })).ok,
    ).toBe(true);
    expect(await delivered).toMatchObject({ id: first.data.message.id, isRead: false });
    expect(
      (await emit(patient, 'message:read', { ...room(), messageId: first.data.message.id })).ok,
    ).toBe(false);
    const receipt = incoming(patient, 'message:read');
    expect(
      (await emit(doctor, 'message:read', { ...room(), messageId: first.data.message.id })).ok,
    ).toBe(true);
    expect((await receipt).isRead).toBe(true);
    const back = incoming(patient, 'message:created');
    const reply = await send(doctor, 'Synthetic two');
    expect((await back).id).toBe(reply.data.message.id);
    patient.disconnect();
    const missed = await send(doctor, 'Synthetic three');
    patient = await connect(a, f.patient.token);
    expect((await emit(patient, 'conversation:join', room())).ok).toBe(true);
    const sync = await get(
      '/' + id + '/messages?after=' + reply.data.message.id,
      f.patient.token,
    ).expect(200);
    expect(sync.body).toMatchObject({
      items: [{ id: missed.data.message.id, sequence: 3 }],
      hasMore: false,
    });
    expect(await f.db.message.count({ where: { conversationId: id } })).toBe(3);
    expect((await get('/' + id, f.patient.token).expect(200)).body).toMatchObject({ unread: 2 });
    await get('/' + id + '/messages', f.outsider.token).expect(404);
    expect(leak).toEqual([]);
  });
  it('scopes favorites, search, unread filters and presence to eligible peers', async () => {
    const patch = await request(a.getHttpServer() as Server)
      .patch(base + '/' + id + '/favorite')
      .set('Authorization', 'Bearer ' + f.patient.token)
      .send({ favorite: true });
    expect(patch.status).toBe(200);
    expect((await get('?filter=favorites&q=doctor', f.patient.token)).body).toMatchObject({
      items: [{ id, favorite: true }],
    });
    expect((await get('?filter=favorites', f.doctor.token)).body).toMatchObject({ items: [] });
    expect((await get('?filter=unread', f.patient.token)).body).toMatchObject({
      items: [{ id, unread: 2 }],
    });
    expect((await emit(patient, 'presence:get', room())).data).toMatchObject({ online: true });
    expect((await emit(outsider, 'presence:get', room())).ok).toBe(false);
    await get('/' + id + '/messages?after=' + randomUUID(), f.patient.token).expect(404);
  });
  it('keeps committed messages retrievable through a subscriber interruption', async () => {
    const t = b.get(ChatTransport);
    expect(t.prefix).toMatch(/:test:1$/);
    const sub = t.sub!;
    sub.disconnect();
    await delay(25);
    const lost: WireMessage[] = [];
    const observe = (m: WireMessage): number => lost.push(m);
    doctor.on('message:created', observe);
    const key = randomUUID(),
      result = await send(patient, 'Synthetic recovery', key);
    expect(result.ok).toBe(true);
    expect(
      (await get('/' + id + '/messages?limit=1', f.doctor.token).expect(200)).body,
    ).toMatchObject({ items: [{ id: result.data.message.id }] });
    await delay(60);
    doctor.off('message:created', observe);
    expect(lost.some((m) => m.id === result.data.message.id)).toBe(false);
    await sub.connect();
    await delay(100);
    const notice = incoming(doctor, 'message:created');
    const next = await send(patient, 'Synthetic resumed');
    expect((await notice).id).toBe(next.data.message.id);
  });
  it('validates and signs only authorized private images and expires a real download', async () => {
    const img = await sharp({ create: { width: 12, height: 12, channels: 3, background: 'white' } })
      .png()
      .toBuffer();
    const post = (token: string, buf: Buffer, mime: string): request.Test =>
      request(a.getHttpServer() as Server)
        .post(base + '/' + id + '/messages')
        .set('Authorization', 'Bearer ' + token)
        .field('clientMessageId', randomUUID())
        .field('body', 'Synthetic caption')
        .attach('image', buf, { filename: 'synthetic.png', contentType: mime });
    await post(f.outsider.token, img, 'image/png').expect(404);
    await post(f.patient.token, Buffer.from('Synthetic document'), 'application/pdf').expect(400);
    await post(f.patient.token, Buffer.alloc(5 * 1024 * 1024 + 1), 'image/png').expect(413);
    const uploaded = await post(f.patient.token, img, 'image/png').expect(201);
    const msg = (uploaded.body as { message: WireMessage }).message;
    const stored = await f.db.message.findUniqueOrThrow({ where: { id: msg.id } });
    keys.push(stored.attachmentUrl!);
    expect(JSON.stringify(uploaded.body)).not.toContain(stored.attachmentUrl);
    const path = '/' + id + '/messages/' + msg.id + '/attachment';
    await get(path, f.outsider.token).expect(404);
    const signed = (await get(path, f.doctor.token).expect(200)).body as {
      url: string;
      expiresInSec: number;
    };
    expect(signed.expiresInSec).toBe(1);
    expect((await fetch(signed.url.split('?')[0])).status).toBe(403);
    expect((await fetch(signed.url)).status).toBe(200);
    await delay(2100);
    expect((await fetch(signed.url)).status).toBe(403);
  });
  it('rejects spoofed identities and removes repeatedly invalid clients', async () => {
    const bad = await connect(b, f.outsider.token);
    const closed = new Promise<void>((resolve) => bad.once('disconnect', () => resolve()));
    expect(
      (
        await emit(bad, 'message:send', {
          ...room(),
          senderId: f.doctor.actor.id,
          clientMessageId: randomUUID(),
          body: 'Synthetic',
        })
      ).status,
    ).toBe(400);
    for (let i = 0; i < 9 && bad.connected; i++) {
      try {
        await emit(bad, 'unknown', {});
      } catch {
        break;
      }
    }
    await closed;
  });
  it('enforces shared per-user send limits across servers', async () => {
    const quota = a.get(ChatTransport).cfg.get('CHAT_SEND_PER_MIN', { infer: true });
    for (let i = 0; i < quota; i++)
      await b
        .get(ChatTransport)
        .limit('SEND', f.outsider.actor.id)
        .catch(() => undefined);
    const result = await send(outsider, 'Synthetic throttled');
    expect(result.status).toBe(429);
  });
  it('rechecks idle recipients on fanout immediately after session revocation', async () => {
    const seen: unknown[] = [];
    patient.on('message:created', (m: unknown) => seen.push(m));
    await f.db.refreshToken.update({
      where: { id: f.patient.actor.sessionId },
      data: { revokedAt: new Date() },
    });
    const closed = new Promise<void>((resolve) => patient.once('disconnect', () => resolve()));
    expect((await send(doctor, 'Synthetic revoked')).ok).toBe(true);
    await closed;
    expect(seen).toEqual([]);
    await expect(connect(a, f.patient.token)).rejects.toThrow();
    await get('/' + id + '/messages', f.patient.token).expect(401);
  });
});
