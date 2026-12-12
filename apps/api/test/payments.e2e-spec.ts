import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { configureApp } from '../src/app.setup';
import { TokenSessionService } from '../src/modules/auth/token-session.service';
import request from 'supertest';
import { paymentModule, paymentFixture, FixtureProvider, signature } from './payment-fixture';
import { RedisService } from '../src/common/redis/redis.service';
describe('Payment API', () => {
  let app: INestApplication,
    server: Server,
    provider: FixtureProvider,
    f: Awaited<ReturnType<typeof paymentFixture>>,
    admin: string;
  const base = '/api/v1';
  const post = (path: string, token: string): request.Test =>
    request(server)
      .post(base + path)
      .auth(token, { type: 'bearer' });
  const get = (path: string, token: string): request.Test =>
    request(server)
      .get(base + path)
      .auth(token, { type: 'bearer' });
  beforeAll(async () => {
    const m = await paymentModule();
    provider = m.provider;
    app = m.module.createNestApplication({ bufferLogs: true });
    configureApp(app);
    await app.init();
    server = app.getHttpServer() as Server;
    await app.get(RedisService).clearTestRateLimitKeys('auth:ratelimit:pay-');
    f = await paymentFixture(app);
    admin = (await app.get(TokenSessionService).createSessionAndTokens(f.admin, false, {}))
      .accessToken;
  });
  afterAll(async () => {
    await f?.cleanup();
    await app?.close();
  });
  it('enforces authentication, resource ownership, role and server pricing', async () => {
    const i = await f.booking();
    await request(server)
      .post(base + '/payments/checkout')
      .send(i)
      .expect(401);
    await post('/payments/checkout', f.outsider.token).send(i).expect(404);
    await post('/payments/checkout', f.doctor.token).send(i).expect(403);
    await post('/payments/checkout', f.patient.token)
      .send({ ...i, amount: 1 })
      .expect(400);
    await f.db.consultation.update({
      where: { id: i.consultationId },
      data: { holdExpiresAt: new Date(0) },
    });
    await post('/payments/checkout', f.patient.token).send(i).expect(409);
  });
  it('accepts only authenticated evidence, isolates history and receipt PDF, and requires an administrator for refunds', async () => {
    const i = await f.booking();
    const c = await post('/payments/checkout', f.patient.token).send(i).expect(201);
    const ref = (c.body as { reference: string }).reference;
    const t = provider.events.get(ref)!;
    const hook = base + '/payments/paymob/webhook',
      body = { type: 'TRANSACTION', obj: t };
    await request(server).post(hook).send(body).expect(401);
    await request(server)
      .post(hook)
      .query({ hmac: '0'.repeat(128) })
      .send(body)
      .expect(401);
    await get('/payments/' + ref, f.patient.token)
      .expect(200)
      .expect((r) => expect(r.body).toMatchObject({ status: 'pending' }));
    await request(server)
      .post(hook)
      .query({ hmac: signature(t) })
      .send(body)
      .expect(200);
    await get('/payments/' + ref, f.outsider.token).expect(404);
    const p = (await get('/payments/' + ref, f.patient.token).expect(200)).body as {
      invoice: { id: string };
    };
    expect((await get('/payments?status=successful', f.patient.token).expect(200)).body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ referenceCode: ref, amountEgp: '123.45', currency: 'EGP' }),
      ]),
    );
    await get('/billing/invoices/' + p.invoice.id + '/pdf', f.outsider.token).expect(404);
    await get('/billing/invoices/' + p.invoice.id + '/pdf', f.patient.token)
      .expect(200)
      .expect('Content-Type', /pdf/);
    await get('/admin/payments/' + ref, f.patient.token).expect(403);
    await post('/admin/payments/' + ref + '/refunds', f.patient.token)
      .send({ requestKey: randomUUID(), amountMinor: 10 })
      .expect(403);
    await post('/admin/payments/' + ref + '/refunds', admin)
      .send({ requestKey: randomUUID(), amountMinor: 10 })
      .expect(201)
      .expect((r) => expect(r.body).toMatchObject({ status: 'confirmed' }));
  });
  it('lists and changes only owned display references', async () => {
    const m = await f.db.paymentMethodRecord.create({
      data: {
        userId: f.patient.actor.id,
        paymobToken: 'synthetic-placeholder',
        cardBrand: 'Synthetic',
        last4: '2345',
        expiryMonth: 12,
        expiryYear: 2030,
      },
    });
    const route = '/billing/payment-methods';
    const list = await get(route, f.patient.token).expect(200);
    expect(JSON.stringify(list.body)).not.toContain('synthetic-placeholder');
    await request(server)
      .patch(base + route + '/' + m.id + '/default')
      .auth(f.outsider.token, { type: 'bearer' })
      .expect(404);
    await request(server)
      .patch(base + route + '/' + m.id + '/default')
      .auth(f.patient.token, { type: 'bearer' })
      .expect(200);
    await request(server)
      .delete(base + route + '/' + m.id)
      .auth(f.patient.token, { type: 'bearer' })
      .expect(200);
  });
});
