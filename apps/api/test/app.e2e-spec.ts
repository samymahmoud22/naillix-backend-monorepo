import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { Server } from 'node:http';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';

describe('Naillix API Bootstrap & Database Health (e2e)', () => {
  let app: INestApplication;
  let httpServer: Server;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.SWAGGER_ENABLED = 'true';

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication({ bufferLogs: true });
    configureApp(app);
    await app.init();
    httpServer = app.getHttpServer() as Server;
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /api/v1/health/live returns 200 and sets X-Request-Id header', async () => {
    const res = await request(httpServer).get('/api/v1/health/live').expect(200);

    expect(res.headers['x-request-id']).toBeDefined();
    expect(res.body).toMatchObject({
      status: 'ok',
      service: 'naillix-api',
      version: '0.1.0',
    });
  });

  it('GET /api/v1/health/ready?verbose=true verifies live PostgreSQL and Redis connectivity', async () => {
    const customReqId = 'e2e-correlation-id-001';
    const res = await request(httpServer)
      .get('/api/v1/health/ready?verbose=true')
      .set('X-Request-Id', customReqId)
      .expect(200);

    expect(res.headers['x-request-id']).toBe(customReqId);
    expect(res.body).toMatchObject({
      status: 'ready',
      service: 'naillix-api',
      timezone: 'Africa/Cairo',
      checks: {
        api: 'up',
        database: 'up',
        redis: 'up',
        storage: 'up',
      },
    });
    expect(
      typeof (res.body as { checks: { databaseLatencyMs?: unknown } }).checks.databaseLatencyMs,
    ).toBe('number');
  });

  it('rejects non-whitelisted query params with normalized 400 error', async () => {
    const res = await request(httpServer).get('/api/v1/health?unexpected=1').expect(400);

    expect(res.body).toMatchObject({
      statusCode: 400,
      errorCode: 'BAD_REQUEST',
      message: 'Request validation failed',
      path: '/api/v1/health?unexpected=1',
    });
    expect(Array.isArray((res.body as { details?: unknown }).details)).toBe(true);
  });

  it('returns normalized 404 JSON for unknown routes', async () => {
    const res = await request(httpServer).get('/api/v1/does-not-exist').expect(404);

    expect(res.body).toMatchObject({
      statusCode: 404,
      errorCode: 'NOT_FOUND',
      path: '/api/v1/does-not-exist',
    });
  });

  it('exposes OpenAPI Swagger JSON at /api/docs-json', async () => {
    const res = await request(httpServer).get('/api/docs-json').expect(200);
    const body = res.body as { info?: { title?: string }; paths?: Record<string, unknown> };

    expect(body.info?.title).toBe('Naillix Backend API');
    expect(body.paths?.['/api/v1/health/live']).toBeDefined();
    expect(body.paths?.['/api/v1/auth/register']).toBeDefined();
    expect(body.paths?.['/api/v1/auth/login']).toBeDefined();
    expect(body.paths?.['/api/v1/users/me']).toBeDefined();
    expect(body.paths?.['/api/v1/users/me/preferences']).toBeDefined();
    expect(body.paths?.['/api/v1/users/me/notification-preferences']).toBeDefined();
    expect(body.paths?.['/api/v1/patients/me']).toBeDefined();
    expect(body.paths?.['/api/v1/patients/me/avatar']).toBeDefined();
    expect(body.paths?.['/api/v1/doctors/me']).toBeDefined();
    expect(body.paths?.['/api/v1/doctors/me/avatar']).toBeDefined();
    expect(body.paths?.['/api/v1/doctors/me/availability']).toBeDefined();
    expect(body.paths?.['/api/v1/doctors']).toBeDefined();
    expect(body.paths?.['/api/v1/doctors/{id}']).toBeDefined();
    expect(body.paths?.['/api/v1/doctors/me/verification']).toBeDefined();
    expect(body.paths?.['/api/v1/doctors/me/verification/submit']).toBeDefined();
    expect(body.paths?.['/api/v1/doctors/me/verification/resubmit']).toBeDefined();
    expect(body.paths?.['/api/v1/doctors/me/verification/history']).toBeDefined();
    expect(body.paths?.['/api/v1/doctors/me/documents']).toBeDefined();
    expect(body.paths?.['/api/v1/doctors/me/documents/{docType}/download']).toBeDefined();
    expect(body.paths?.['/api/v1/admin/doctors']).toBeDefined();
    expect(body.paths?.['/api/v1/admin/doctors/{id}']).toBeDefined();
    expect(body.paths?.['/api/v1/admin/doctors/{id}/verify']).toBeDefined();
    expect(body.paths?.['/api/v1/admin/doctors/{id}/verification-history']).toBeDefined();
    expect(
      body.paths?.['/api/v1/admin/doctors/{id}/documents/{documentId}/download'],
    ).toBeDefined();
    expect(body.paths?.['/api/v1/notifications']).toBeDefined();
    expect(body.paths?.['/api/v1/notifications/unread-count']).toBeDefined();
    expect(body.paths?.['/api/v1/notifications/read-all']).toBeDefined();
    expect(body.paths?.['/api/v1/notifications/devices']).toBeDefined();
    expect(body.paths?.['/api/v1/notifications/devices/{deviceId}']).toBeDefined();
    expect(body.paths?.['/api/v1/notifications/{id}']).toBeDefined();
    expect(body.paths?.['/api/v1/notifications/{id}/read']).toBeDefined();
  });
});
