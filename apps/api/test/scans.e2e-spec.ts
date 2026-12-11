import { randomUUID } from 'node:crypto';
import { verifiedTestPayment } from './consultation-fixtures';
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import sharp from 'sharp';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { StorageService } from '../src/common/storage/storage.service';
import { TokenSessionService } from '../src/modules/auth/token-session.service';
import { ScanWorker } from '../src/modules/scans/scan-worker';
import { RedisService } from '../src/common/redis/redis.service';

jest.setTimeout(180000);
describe('Private scan workflow (synthetic images)', () => {
  let app: INestApplication, db: PrismaService, server: Server, fixture: Server;
  let patient: string, other: string, doctor: string, patientId: string, photo: Buffer;
  const users: string[] = [];
  const external = process.env.SCAN_TEST_AI_URL;
  const originalUrl = process.env.AI_SERVICE_URL;
  const originalKey = process.env.AI_SERVICE_API_KEY;
  let createdPlan: string | undefined;
  let calls = 0;
  let rejectNext = false;
  let retakeNext = false;
  const create = (token = patient, key = randomUUID()): request.Test =>
    request(server)
      .post('/api/v1/scans')
      .set('Authorization', 'Bearer ' + token)
      .set('Idempotency-Key', key);
  const get = (path: string, token = patient): request.Test =>
    request(server)
      .get('/api/v1/scans' + path)
      .set('Authorization', 'Bearer ' + token);
  const images = (id: string): request.Test =>
    request(server)
      .post('/api/v1/scans/' + id + '/images')
      .set('Authorization', 'Bearer ' + patient);
  const submit = (id: string): request.Test =>
    request(server)
      .post('/api/v1/scans/' + id + '/submit')
      .set('Authorization', 'Bearer ' + patient);
  beforeAll(async () => {
    if (
      new URL(process.env.TEST_DATABASE_URL ?? '').pathname !== '/naillix_test' ||
      process.env.TEST_S3_BUCKET === process.env.S3_BUCKET ||
      !process.env.TEST_S3_BUCKET
    )
      throw Error('Isolated test storage and database required');
    if (!external) {
      fixture = createServer((req, res) => {
        req.resume();
        req.once('end', () => {
          ++calls;
          if (req.headers['x-internal-api-key'] !== 'synthetic-contract-test') {
            res.writeHead(401).end();
            return;
          }
          if (retakeNext) {
            retakeNext = false;
            res.writeHead(422).end();
            return;
          }
          if (rejectNext) {
            rejectNext = false;
            res.writeHead(503).end();
            return;
          }
          res.writeHead(200, { 'content-type': 'application/json' }).end(
            JSON.stringify({
              correlation_id: req.headers['x-request-id'],
              result: { kind: 'simulation', model_version: 'mock-v1' },
            }),
          );
        });
      });
      await new Promise<void>((resolve) => fixture.listen(0, '127.0.0.1', resolve));
      process.env.AI_SERVICE_URL = 'http://127.0.0.1:' + (fixture.address() as AddressInfo).port;
      process.env.AI_SERVICE_API_KEY = 'synthetic-contract-test';
    } else {
      process.env.AI_SERVICE_URL = external;
    }
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    module.get(ConfigService).set('AI_SERVICE_URL', process.env.AI_SERVICE_URL);
    module.get(ConfigService).set('AI_SERVICE_API_KEY', process.env.AI_SERVICE_API_KEY);
    app = module.createNestApplication({ bufferLogs: true });
    configureApp(app);
    await app.init();
    server = app.getHttpServer() as Server;
    db = app.get(PrismaService);
    await app.get(RedisService).clearTestRateLimitKeys('auth:ratelimit:scan-');
    async function token(role: 'patient' | 'doctor'): Promise<string> {
      const user = await db.user.create({
        data: {
          email: randomUUID() + '@naillix.test',
          role,
          fullName: 'Synthetic scan test',
          emailVerifiedAt: new Date(),
        },
      });
      users.push(user.id);
      return (await app.get(TokenSessionService).createSessionAndTokens(user, false, {}))
        .accessToken;
    }
    patient = await token('patient');
    patientId = users[0];
    other = await token('patient');
    doctor = await token('doctor');
    const pixels = Buffer.from(Array.from({ length: 64 * 64 * 3 }, (_, i) => i % 251));
    photo = await sharp(pixels, { raw: { width: 64, height: 64, channels: 3 } })
      .png()
      .toBuffer();
  });
  afterAll(async () => {
    if (db) {
      const stored = await db.scanImage.findMany({ where: { scan: { patientId: { in: users } } } });
      for (const image of stored) await app.get(StorageService).deleteObject(image.imageUrl);
      await db.auditLog.deleteMany({ where: { actorId: { in: users } } });
      await db.consultation.deleteMany({ where: { doctorId: { in: users } } });
      await db.payment.deleteMany({ where: { userId: { in: users }, provider: 'synthetic' } });
      await db.subscription.deleteMany({ where: { userId: { in: users } } });
      if (createdPlan) await db.plan.delete({ where: { id: createdPlan } });
      await db.nailScan.deleteMany({ where: { patientId: { in: users } } });
      await db.user.deleteMany({ where: { id: { in: users } } });
    }
    await app?.close();
    if (fixture) await new Promise<void>((resolve) => fixture.close(() => resolve()));
    if (originalUrl) process.env.AI_SERVICE_URL = originalUrl;
    else delete process.env.AI_SERVICE_URL;
    if (originalKey) process.env.AI_SERVICE_API_KEY = originalKey;
    else delete process.env.AI_SERVICE_API_KEY;
  });
  it('requires authentication and rejects client-selected policy and report unlocks', async () => {
    await request(server).get('/api/v1/scans').expect(401);
    await create().send({ platform: 'web', isReportUnlocked: true }).expect(400);
    await create(doctor).send({}).expect(403);
  });
  it('locks idempotency keys per patient and refuses an empty submission', async () => {
    const key = randomUUID();
    const first = await create(patient, key).send({}).expect(201);
    await create(patient, key).send({}).expect(409);
    await submit((first.body as { id: string }).id).expect(400);
  });
  it('compensates a multi-file upload when the second image is invalid', async () => {
    const id = ((await create().send({})).body as { id: string }).id;
    const storage = app.get(StorageService);
    const cleanup = jest.spyOn(storage, 'deleteObject');
    try {
      await images(id)
        .attach('images', photo, 'ok.png')
        .attach('images', Buffer.from('invalid'), 'bad.png')
        .expect(400);
      expect(await db.scanImage.count({ where: { scanId: id } })).toBe(0);
      expect(cleanup).toHaveBeenCalledTimes(1);
      expect(await storage.objectExists(cleanup.mock.calls[0][0])).toBe(false);
    } finally {
      cleanup.mockRestore();
    }
  });
  it('enforces MIME, byte size, mobile image count and cumulative concurrent uploads', async () => {
    const id = ((await create().send({})).body as { id: string }).id;
    await images(id)
      .attach('images', photo, { filename: 'mismatch.jpg', contentType: 'image/jpeg' })
      .expect(400);
    await images(id)
      .attach('images', Buffer.alloc(10 * 1024 * 1024 + 1), 'large.png')
      .expect(413);
    await images(id)
      .attach('images', photo, 'a.png')
      .attach('images', photo, 'b.png')
      .attach('images', photo, 'c.png')
      .attach('images', photo, 'd.png')
      .expect(400);
    const results = await Promise.all(
      [1, 2].map(() =>
        images(id).attach('images', photo, 'a.png').attach('images', photo, 'b.png'),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
  });
  it('enforces the server-selected web limit across requests', async () => {
    const config = app.get(ConfigService);
    config.set('SCAN_CLIENT_POLICY', 'web');
    try {
      const { id } = (await create().send({}).expect(201)).body as { id: string };
      const batch = images(id);
      for (let i = 0; i < 10; i++) batch.attach('images', photo, 'web.png');
      await batch.expect(201);
      await images(id).attach('images', photo, 'extra.png').expect(400);
    } finally {
      config.set('SCAN_CLIENT_POLICY', 'mobile');
      delete process.env.SCAN_CLIENT_POLICY;
    }
  });
  it('requires a matching patient and booked scan even for a verified Pro doctor', async () => {
    const { id } = (await create().send({}).expect(201)).body as { id: string };
    const doctorId = users[2];
    await db.doctorProfile.create({
      data: { userId: doctorId, specialty: 'Synthetic', verificationStatus: 'verified' },
    });
    let plan = await db.plan.findUnique({ where: { code: 'naillix_pro_monthly' } });
    if (!plan) {
      plan = await db.plan.create({
        data: {
          code: 'naillix_pro_monthly',
          nameEn: 'Synthetic',
          nameAr: 'Synthetic',
          targetRole: 'doctor',
          billingInterval: 'monthly',
          priceEgp: 1,
        },
      });
      createdPlan = plan.id;
    }
    await db.subscription.create({
      data: {
        userId: doctorId,
        planId: plan.id,
        planCode: plan.code,
        status: 'active',
        currentPeriodStart: new Date(Date.now() - 3600000),
        currentPeriodEnd: new Date(Date.now() + 3600000),
      },
    });
    await get('/' + id, doctor).expect(404);
    const consult = await db.consultation.create({
      data: {
        type: 'chat',
        feeEgp: 1,
        scheduledAt: new Date(),
        doctorId,
        patientId: users[1],
        scanId: id,
        status: 'scheduled',
      },
    });
    await get('/' + id, doctor).expect(404);
    await db.consultation.update({
      where: { id: consult.id },
      data: { patientId, status: 'pending_payment' },
    });
    await get('/' + id, doctor).expect(404);
    await db.consultation.update({ where: { id: consult.id }, data: { status: 'scheduled' } });
    await get('/' + id, doctor).expect(404);
    await verifiedTestPayment(db, consult.id);
    expect((await get('/' + id, doctor).expect(200)).body).toMatchObject({ fullAccess: true });
  });
  it('queues multipart creation and reports a safe photo-retake failure', async () => {
    const flat = await sharp({
      create: { width: 64, height: 64, channels: 3, background: 'white' },
    })
      .png()
      .toBuffer();
    retakeNext = !external;
    const res = await create()
      .field('symptoms', 'pain')
      .attach('images', flat, 'flat.png')
      .expect(201);
    const { id, processingState } = res.body as { id: string; processingState: string };
    expect(processingState).toBe('queued');
    const deadline = Date.now() + 30000;
    while (
      Date.now() < deadline &&
      (await db.nailScan.findUniqueOrThrow({ where: { id } })).processingState !== 'failed'
    ) {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    expect((await get('/' + id).expect(200)).body).toMatchObject({
      processingState: 'failed',
      failureCode: 'RETAKE_PHOTO',
      report: null,
    });
  });
  it('processes a two-image scan, fences concurrent submissions, and enforces preview, report and deletion permissions', async () => {
    const previousCalls = calls;
    const id = (
      (
        await create()
          .send({
            patientNote: 'Synthetic note',
            symptoms: ['pain'],
            geneticDiagnosisFlag: 'not_sure',
          })
          .expect(201)
      ).body as { id: string }
    ).id;
    await images(id).attach('images', photo, 'a.png').attach('images', photo, 'b.png').expect(201);
    await get('/' + id, other).expect(404);
    await get('/' + id, doctor).expect(404);
    rejectNext = !external;
    const results = await Promise.all([submit(id), submit(id)]);
    expect(results.map((r) => r.status).sort()).toEqual([202, 409]);
    const until = Date.now() + 150000;
    while (Date.now() < until) {
      const scan = await db.nailScan.findUniqueOrThrow({ where: { id } });
      if (['completed', 'failed'].includes(scan.processingState)) break;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    const row = await db.nailScan.findUniqueOrThrow({ where: { id } });
    expect({ state: row.processingState, failure: row.failureCode }).toEqual({
      state: 'completed',
      failure: null,
    });
    if (!external) {
      expect(row.attempt).toBe(2);
      expect(calls - previousCalls).toBe(3);
    }
    await app.get(ScanWorker).process(id);
    expect((await db.nailScan.findUniqueOrThrow({ where: { id } })).attempt).toBe(row.attempt);
    const preview = await get('/' + id).expect(200);
    expect(preview.body).toMatchObject({
      source: external ? 'screening' : 'simulation',
      fullAccess: false,
      report: null,
      processingState: 'completed',
    });
    expect(preview.body).not.toHaveProperty('aiRawResponse');
    const signed = (preview.body as { images: { url: string }[] }).images[0].url;
    expect((await fetch(signed)).status).toBe(200);
    expect((await fetch(signed.split('?')[0])).status).toBe(403);
    await get('/' + id + '/pdf').expect(403);
    await db.nailScan.update({ where: { id }, data: { isReportUnlocked: true } });
    const full = await get('/' + id).expect(200);
    expect((full.body as { report: { images: unknown[] } }).report.images).toHaveLength(2);
    const pdf = await get('/' + id + '/pdf').expect(external ? 200 : 409);
    if (external) {
      expect(pdf.headers['content-type']).toContain('application/pdf');
      expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    }
    const history = await get('?q=' + id + '&page=1&limit=1').expect(200);
    expect(history.body).toMatchObject({ total: 1, items: [{ id }] });
    expect(JSON.stringify(history.body)).not.toContain('Synthetic note');
    await request(server)
      .delete('/api/v1/scans/' + id)
      .set('Authorization', 'Bearer ' + other)
      .expect(404);
    await request(server)
      .delete('/api/v1/scans/' + id)
      .set('Authorization', 'Bearer ' + patient)
      .expect(204);
    await get('/' + id).expect(404);
    await app.get(ScanWorker).process(id);
    expect(
      await db.auditLog.count({ where: { actorId: patientId, targetId: id, action: 'scan.full' } }),
    ).toBe(1);
  });
});
