import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { configureApp } from '../src/app.setup';
import { TokenSessionService } from '../src/modules/auth/token-session.service';
import { paymentModule, FixtureProvider, signature } from './payment-fixture';
import { subscriptionFixture } from './subscription-fixture';
import type { MembershipView } from '../src/modules/subscriptions/subscription.dto';
import { RedisService } from '../src/common/redis/redis.service';
describe('Subscription API', () => {
  let app: INestApplication,
    server: Server,
    provider: FixtureProvider,
    f: Awaited<ReturnType<typeof subscriptionFixture>>,
    admin: string;
  const base = '/api/v1';
  const get = (url: string, token: string): request.Test =>
    request(server)
      .get(base + url)
      .auth(token, { type: 'bearer' });
  const post = (url: string, token: string): request.Test =>
    request(server)
      .post(base + '/subscriptions/' + url)
      .auth(token, { type: 'bearer' });
  const input = (): { requestKey: string; method: string; planCode: string } => ({
    requestKey: randomUUID(),
    method: 'bank_card',
    planCode: f.plan.code,
  });
  beforeAll(async () => {
    const m = await paymentModule();
    provider = m.provider;
    app = m.module.createNestApplication({ bufferLogs: true });
    configureApp(app);
    await app.init();
    server = app.getHttpServer() as Server;
    await app.get(RedisService).clearTestRateLimitKeys('auth:ratelimit:pay-');
  });
  beforeEach(async () => {
    f = await subscriptionFixture(app, 'yearly');
    admin = (await app.get(TokenSessionService).createSessionAndTokens(f.admin, false, {}))
      .accessToken;
  });
  afterEach(async () => {
    await f.cleanup();
  });
  afterAll(async () => {
    await app.close();
  });
  it('lists public role-filtered plans and free benefits, excludes report sales', async () => {
    const res = await request(server)
      .get(base + '/plans?role=patient')
      .expect(200);
    expect(res.body).toContainEqual(expect.objectContaining({ code: 'naillix_free' }));
    expect(res.text).not.toMatch(/naillix_pro|ai_report_single/);
    await request(server)
      .get(base + '/plans/' + f.plan.code)
      .expect(200);
    await request(server)
      .get(base + '/plans/not_found')
      .expect(404);
    const me = await get('/subscriptions/me', f.patient.token).expect(200);
    const membership = me.body as MembershipView;
    expect(membership.current).toBeNull();
    expect(membership.features).toContain('scan.preview');
    expect(me.text).not.toContain('report.full');
  });
  it('rejects role and input overrides before payment', async () => {
    await request(server)
      .post(base + '/subscriptions/checkout')
      .send(input())
      .expect(401);
    await post('checkout', f.doctor.token).send(input()).expect(403);
    for (const key of ['userId', 'amount', 'billingInterval', 'currentPeriodEnd', 'status'])
      await post('checkout', f.patient.token)
        .send({ ...input(), [key]: 1 })
        .expect(400);
    await post('checkout', f.patient.token)
      .send({ ...input(), planCode: 'naillix_missing' })
      .expect(404);
  });
  it('audits admin edits, prevents self approval and blocks unconfirmed or disabled checkout', async () => {
    const patch = (token: string): request.Test =>
      request(server)
        .patch(base + '/admin/plans/' + f.plan.code)
        .auth(token, { type: 'bearer' });
    await patch(f.patient.token).send({ isActive: false }).expect(403);
    await patch(admin).send({ isPriceConfirmed: true }).expect(400);
    await patch(admin).send({ isActive: false }).expect(200);
    await post('checkout', f.patient.token).send(input()).expect(409);
    await patch(admin).send({ priceEgp: '99.80', isActive: true }).expect(200);
    await post('checkout', f.patient.token).send(input()).expect(409);
    expect(
      await f.db.auditLog.count({ where: { targetId: f.plan.id, action: 'plan.updated' } }),
    ).toBe(2);
  });
  it('activates an annual period only after signed confirmation and protects renewal, receipt and method ownership', async () => {
    const token = f.patient.token;
    const res = await post('checkout', token).send(input()).expect(201);
    const ref = (res.body as { reference: string }).reference;
    const t = provider.events.get(ref)!;
    const callback = (): request.Test =>
      request(server)
        .post(base + '/payments/paymob/webhook')
        .send({ type: 'TRANSACTION', obj: t });
    await callback().expect(401);
    expect((await get('/subscriptions/me', token)).body).toMatchObject({
      current: null,
      pendingReference: ref,
    });
    await callback()
      .query({ hmac: signature(t) })
      .expect(200);
    const me = (await get('/subscriptions/me', token).expect(200)).body as MembershipView;
    const s = me.current!;
    expect(s.billingInterval).toBe('yearly');
    expect(me.features).toContain('report.full');
    await get('/billing/invoices/' + s.receiptId + '/pdf', token).expect(200);
    await get('/billing/invoices/' + s.receiptId + '/pdf', f.outsider.token).expect(404);
    await post('renew', f.outsider.token)
      .send({ subscriptionId: s.id, method: 'bank_card', requestKey: randomUUID() })
      .expect(404);
    await post('cancel', f.outsider.token).send({ subscriptionId: s.id }).expect(404);
    const method = await f.db.paymentMethodRecord.create({
      data: {
        userId: f.patient.actor.id,
        last4: '1234',
        expiryMonth: 12,
        expiryYear: 2032,
        paymobToken: 'synthetic-reference',
      },
    });
    const update = await request(server)
      .put(base + '/subscriptions/me/payment-method')
      .auth(token, { type: 'bearer' })
      .send({ paymentMethodId: method.id })
      .expect(200);
    expect(update.text).not.toContain('synthetic-reference');
    await post('cancel', token).send({ subscriptionId: s.id, reason: 'cost' }).expect(201);
    expect((await get('/subscriptions/history', token)).body).toContainEqual(
      expect.objectContaining({ status: 'canceled', reference: ref }),
    );
    expect((await get('/subscriptions/history', f.outsider.token)).body).toEqual([]);
  });
});
