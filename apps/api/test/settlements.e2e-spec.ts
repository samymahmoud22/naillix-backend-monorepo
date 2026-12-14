import { randomUUID, createDecipheriv } from 'node:crypto';
import request from 'supertest';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { configureApp } from '../src/app.setup';
import { financeModule, financeFixture, type FinanceFixture } from './settlement-fixture';
import { PasswordService } from '../src/modules/auth/password.service';
import { RedisService } from '../src/common/redis/redis.service';
import { SettlementCalculation } from '../src/modules/settlements/settlement-calculation';
import { cycle } from '../src/modules/settlements/settlement-policy';
describe('Settlement HTTP permissions', () => {
  let app: INestApplication,
    env: Awaited<ReturnType<typeof financeModule>>,
    f: FinanceFixture,
    server: Server;
  const base = '/api/v1/doctors/me',
    admin = '/api/v1/admin/settlements';
  const get = (url: string, token = f.doctor.token): request.Test =>
    request(server).get(url).auth(token, { type: 'bearer' });
  const post = (url: string, body: object = {}, token = f.token): request.Test =>
    request(server)
      .post(admin + url)
      .auth(token, { type: 'bearer' })
      .send(body);
  async function batch(): Promise<string> {
    const v = await f.visitPayment();
    await v.complete();
    return (await app
      .get(SettlementCalculation)
      .prepare(f.doctorId, cycle(new Date(Date.now() + 8 * 86400000), 'Africa/Cairo', '09:00')))!;
  }
  beforeAll(async () => {
    env = await financeModule();
    app = env.module.createNestApplication({ bufferLogs: true });
    configureApp(app);
    await app.init();
    server = app.getHttpServer() as Server;
    await app.get(RedisService).clearTestRateLimitKeys('auth:ratelimit:bank-change');
  });
  beforeEach(async () => {
    f = await financeFixture(app, env.cfg);
  });
  afterEach(async () => {
    await f.cleanup();
  });
  afterAll(async () => {
    await app.close();
  });
  it('denies non doctors, missing sessions and expired Pro', async () => {
    await request(server)
      .get(base + '/payments')
      .expect(401);
    await get(base + '/payments', f.patient.token).expect(403);
    await get(base + '/earnings?doctorId=' + randomUUID()).expect(400);
    await get(base + '/earnings?period=week').expect(200);
    await f.db.subscription.updateMany({
      where: { userId: f.doctorId },
      data: { status: 'expired' },
    });
    await get(base + '/earnings').expect(403);
  });
  it('scopes history to the doctor and returns no medical fields', async () => {
    const id = await batch();
    const row = await get(base + '/settlements/' + id).expect(200);
    expect(row.text).not.toMatch(/patient|notes|bankRef|Iban|cipher/i);
    const history = await get(base + '/payments?kind=earning&limit=5').expect(200);
    expect(history.body).toHaveLength(1);
    expect(history.text).not.toContain(f.patient.actor.id);
    await get(base + '/payments?limit=101').expect(400);
    const other = await financeFixture(app, env.cfg);
    try {
      await get(base + '/settlements/' + id, other.doctor.token).expect(404);
      expect((await get(base + '/payments', other.doctor.token)).body).toEqual([]);
    } finally {
      await other.cleanup();
    }
  });
  it('requires password verification, seals the account, masks it and audits without plaintext', async () => {
    const digits = '0'.repeat(25);
    const iban =
      'EG' + String(98 - Number(BigInt(digits + '141600') % 97n)).padStart(2, '0') + digits;
    const currentPassword = randomUUID();
    await f.db.user.update({
      where: { id: f.doctorId },
      data: { passwordHash: await app.get(PasswordService).hashPassword(currentPassword) },
    });
    const update = (b: object, token = f.doctor.token): request.Test =>
      request(server)
        .put(base + '/bank')
        .auth(token, { type: 'bearer' })
        .send(b);
    await update({ iban, currentPassword }, f.token).expect(403);
    await update({ iban, currentPassword, doctorId: randomUUID() }).expect(400);
    await update({ iban, currentPassword: 'incorrect' }).expect(403);
    await update({ iban, currentPassword }).expect(200, {
      last4: '0000',
      ownershipVerified: false,
    });
    const d = await f.db.doctorProfile.findUniqueOrThrow({ where: { userId: f.doctorId } });
    const [, nonce, tag, encrypted] = d.payoutBankIbanEnc!.split('.');
    const cipher = createDecipheriv(
      'aes-256-gcm',
      Buffer.from(env.cfg.BANK_ENCRYPTION_KEY, 'hex'),
      Buffer.from(nonce, 'base64'),
    );
    cipher.setAAD(Buffer.from(f.doctorId));
    cipher.setAuthTag(Buffer.from(tag, 'base64'));
    expect(cipher.update(encrypted, 'base64', 'ascii') + cipher.final('ascii') === iban).toBe(true);
    const logs = await f.db.auditLog.findMany({
      where: { targetId: f.doctorId, action: 'finance.bank_changed' },
    });
    expect(logs).toHaveLength(1);
    const output = JSON.stringify([
      logs,
      d.payoutBankIbanEnc,
      (await get(base + '/bank').expect(200)).body,
      (await get(base).expect(200)).body,
    ]);
    expect(output.includes(iban) || output.includes(currentPassword)).toBe(false);
    await batch();
    await update({ iban, currentPassword }).expect(409);
  });
  it('separates review, approval and payout grants and rejects client totals', async () => {
    const id = await batch();
    await get(admin).expect(403);
    env.cfg.SETTLEMENT_REVIEWERS = '';
    await get(admin, f.token).expect(403);
    env.cfg.SETTLEMENT_REVIEWERS = f.admin.id;
    env.cfg.SETTLEMENT_APPROVERS = '';
    env.cfg.SETTLEMENT_OPERATORS = '';
    await get(admin + '?status=pending&doctorId=' + f.doctorId, f.token).expect(200);
    await get(admin + '/' + id, f.token).expect(200);
    await post('/' + id + '/approve').expect(403);
    await post('/' + id + '/payout').expect(403);
    env.cfg.SETTLEMENT_APPROVERS = f.admin.id;
    await post('/' + id + '/approve', { amount: 1 }).expect(400);
    await post('/' + id + '/approve').expect(201, { status: 'approved' });
    await post('/' + id + '/approve').expect(409);
    env.cfg.SETTLEMENT_OPERATORS = f.admin.id;
    await post('/' + id + '/payout').expect(201, { status: 'paid' });
    await post('/' + id + '/payout').expect(409);
    await post('/' + id + '/review').expect(409);
    expect((await get(admin + '/audit', f.token)).text).toContain('finance.paid');
  });
  it('exports only authorized non-sensitive fields and holds disputed batches', async () => {
    const id = await batch();
    const csv = await get(admin + '/export?doctorId=' + f.doctorId, f.token).expect(200);
    expect(csv.text).toContain('111.10');
    expect(csv.text).not.toMatch(/bank|@|patient/i);
    await post('/' + id + '/review').expect(201, { status: 'review' });
    await post('/' + id + '/approve').expect(409);
    await get(admin + '/issues', f.token).expect(200);
    await get(admin + '/report?from=2026-12-01T00:00:00Z&to=2025-01-01T00:00:00Z', f.token).expect(
      400,
    );
  });
  it('has no callback or administrator shortcut for forged payout evidence', async () => {
    await post('/webhook', { paid: true }).expect(404);
    await post('/' + randomUUID() + '/payout', { status: 'paid', reference: randomUUID() }).expect(
      400,
    );
  });
});
