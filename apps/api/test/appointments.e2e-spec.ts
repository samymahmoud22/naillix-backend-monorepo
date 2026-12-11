import { randomUUID } from 'node:crypto';
import { verifiedTestPayment } from './consultation-fixtures';
import { Server } from 'node:http';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { UserRole } from '@prisma/client';
import request from 'supertest';
import { BookingExpiry } from '../src/modules/appointments/booking-expiry';
import { dayBounds, localDate } from '../src/modules/appointments/schedule';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TokenSessionService } from '../src/modules/auth/token-session.service';
import type {
  AppointmentDetail,
  AppointmentPage,
  AvailabilityDto,
  BookingReceipt,
} from '../src/modules/appointments/appointments.dto';
type Actor = { id: string; token: string };
const prefix = '/api/v1';
describe('Clinic and video appointment workflow', () => {
  let app: INestApplication,
    db: PrismaService,
    server: Server,
    doc: Actor,
    admin: Actor,
    otherDoctor: Actor;
  const people: Actor[] = [],
    patients: Actor[] = [];
  let createdPlan: string | undefined, subscriptionId: string;
  const day = new Date(Date.now() + 86400000 * 10).toISOString().slice(0, 10);
  const at = (h: number, m = 0): string =>
    day + 'T' + String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':00.000Z';
  const post = (path: string, user: Actor): request.Test =>
    request(server)
      .post(prefix + path)
      .set('Authorization', 'Bearer ' + user.token);
  const get = (path: string, user: Actor): request.Test =>
    request(server)
      .get(prefix + path)
      .set('Authorization', 'Bearer ' + user.token);
  const create = (
    user: Actor,
    time: string,
    key = randomUUID(),
    extra: Record<string, unknown> = {},
  ): request.Test =>
    post('/consultations', user)
      .set('Idempotency-Key', key)
      .send({ doctorId: doc.id, type: 'video', scheduledAt: time, ...extra });
  const move = (id: string, user: Actor, time: string, version = 0): request.Test =>
    post('/consultations/' + id + '/reschedule', user).send({ newScheduledAt: time, version });
  const cancel = (id: string, user: Actor, version = 0): request.Test =>
    post('/consultations/' + id + '/cancel', user).send({
      version,
      reason: 'Synthetic cancellation',
    });
  const slots = (user: Actor): request.Test =>
    get('/doctors/' + doc.id + '/slots', user).query({
      date: day,
      type: 'video',
      timezone: 'Asia/Tokyo',
    });
  async function actor(role: UserRole): Promise<Actor> {
    const user = await db.user.create({
      data: {
        role,
        email: randomUUID() + '@naillix.test',
        fullName: 'Synthetic booking fixture',
        timezone: 'UTC',
        emailVerifiedAt: new Date(),
      },
    });
    const item = {
      id: user.id,
      token: (await app.get(TokenSessionService).createSessionAndTokens(user, false, {}))
        .accessToken,
    };
    people.push(item);
    return item;
  }
  beforeAll(async () => {
    if (new URL(process.env.TEST_DATABASE_URL ?? '').pathname !== '/naillix_test')
      throw Error('Isolated database required');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication({ bufferLogs: true });
    configureApp(app);
    await app.init();
    server = app.getHttpServer() as Server;
    db = app.get(PrismaService);
    doc = await actor('doctor');
    otherDoctor = await actor('doctor');
    admin = await actor('admin');
    for (let i = 0; i < 5; i++) patients.push(await actor('patient'));
    await db.doctorProfile.create({
      data: {
        userId: doc.id,
        specialty: 'Synthetic',
        verificationStatus: 'verified',
        clinicAddress: 'Synthetic clinic',
        videoFeeEgp: '213.27',
        clinicFeeEgp: '398.41',
        sessionDurationMin: 30,
      },
    });
    await db.doctorAvailability.create({
      data: {
        doctorId: doc.id,
        dayOfWeek: new Date(at(0)).getUTCDay(),
        startTime: new Date(at(0)),
        endTime: new Date(at(23)),
      },
    });
    let plan = await db.plan.findUnique({ where: { code: 'naillix_pro_monthly' } });
    if (!plan) {
      plan = await db.plan.create({
        data: {
          code: 'naillix_pro_monthly',
          nameAr: 'Synthetic',
          nameEn: 'Synthetic',
          targetRole: 'doctor',
          billingInterval: 'monthly',
          priceEgp: 1,
        },
      });
      createdPlan = plan.id;
    }
    const sub = await db.subscription.create({
      data: {
        userId: doc.id,
        planId: plan.id,
        planCode: plan.code,
        status: 'active',
        currentPeriodStart: new Date(Date.now() - 3600000),
        currentPeriodEnd: new Date(Date.now() + 3600000),
      },
    });
    subscriptionId = sub.id;
  });
  afterAll(async () => {
    if (db) {
      const ids = people.map((u) => u.id);
      const rows = await db.consultation.findMany({
        where: { doctorId: { in: ids } },
        select: { id: true },
      });
      await db.auditLog.deleteMany({
        where: {
          OR: [
            { actorId: { in: ids } },
            { targetType: 'consultation', targetId: { in: rows.map((r) => r.id) } },
          ],
        },
      });
      await db.consultation.deleteMany({ where: { doctorId: { in: ids } } });
      await db.nailScan.deleteMany({ where: { patientId: { in: ids } } });
      await db.payment.deleteMany({ where: { userId: { in: ids }, provider: 'synthetic' } });
      await db.subscription.deleteMany({ where: { userId: { in: ids } } });
      if (createdPlan) await db.plan.delete({ where: { id: createdPlan } });
      await db.user.deleteMany({ where: { id: { in: ids } } });
    }
    await app?.close();
  });
  it('snapshots the configured checkout hold duration when creating a visit', async () => {
    const config = app.get(ConfigService);
    const original = config.getOrThrow<number>('BOOKING_HOLD_MINUTES');
    const start = Date.now();
    try {
      config.set('BOOKING_HOLD_MINUTES', 3);
      const { appointment } = (await create(patients[0], at(22)).expect(201))
        .body as BookingReceipt;
      const deadline = +new Date(appointment.holdExpiresAt!);
      expect(deadline).toBeGreaterThanOrEqual(start + 180000);
      expect(deadline).toBeLessThanOrEqual(Date.now() + 180000);
    } finally {
      config.set('BOOKING_HOLD_MINUTES', original);
      delete process.env.BOOKING_HOLD_MINUTES;
    }
  });
  it('uses the participant timezone at midnight for today history', async () => {
    const p = patients[3],
      zone = 'Pacific/Kiritimati';
    await db.user.update({ where: { id: p.id }, data: { timezone: zone } });
    const { start } = dayBounds(localDate(new Date(), zone), zone);
    const ids: string[] = [];
    for (const scheduledAt of [new Date(start - 1), new Date(start)]) {
      const row = await db.consultation.create({
        data: {
          doctorId: doc.id,
          patientId: p.id,
          type: 'video',
          status: 'completed',
          scheduledAt,
          feeEgp: '1.00',
        },
      });
      ids.push(row.id);
    }
    const history = (await get('/consultations?timeframe=today', p).expect(200))
      .body as AppointmentPage;
    expect(history.items.map((row) => row.id)).toContain(ids[1]);
    expect(history.items.map((row) => row.id)).not.toContain(ids[0]);
  });
  it('processes a delayed BullMQ hold expiry and records one cancellation', async () => {
    const expiry = new Date(Date.now() + 250);
    const row = await db.consultation.create({
      data: {
        doctorId: doc.id,
        patientId: patients[0].id,
        type: 'clinic',
        status: 'pending_payment',
        scheduledAt: new Date(at(21)),
        feeEgp: '12.34',
        holdExpiresAt: expiry,
      },
    });
    app.get(BookingExpiry).schedule(row.id, expiry);
    const until = Date.now() + 3000;
    while (Date.now() < until) {
      const appt = await db.consultation.findUniqueOrThrow({ where: { id: row.id } });
      if (appt.status === 'canceled') break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(await db.consultation.findUnique({ where: { id: row.id } })).toMatchObject({
      status: 'canceled',
      bookingVersion: 1,
    });
    expect(
      await db.auditLog.count({ where: { targetId: row.id, action: 'appointment.cancelled' } }),
    ).toBe(1);
  });
  it('allows only one of two different bookings to move into the same destination', async () => {
    const p = patients[2],
      q = patients[1];
    const first = (await create(p, at(16)).expect(201)).body as BookingReceipt;
    const second = (await create(q, at(17)).expect(201)).body as BookingReceipt;
    const results = await Promise.all([
      move(first.appointment.id, p, at(18)),
      move(second.appointment.id, q, at(18)),
    ]);
    expect(results.map((row) => row.status).sort()).toEqual([200, 409]);
    const loser = results[0].status === 409 ? first : second;
    expect(await db.consultation.findUnique({ where: { id: loser.appointment.id } })).toMatchObject(
      { bookingVersion: 0, scheduledAt: new Date(loser.appointment.scheduledAt) },
    );
  });
  it('returns valid local display slots and rejects impossible dates and timezones', async () => {
    const list = (await slots(patients[0]).expect(200)).body as AvailabilityDto;
    expect(list).toMatchObject({
      doctorTimezone: 'UTC',
      displayTimezone: 'Asia/Tokyo',
      durationMin: 30,
    });
    expect(list.slots[0].scheduledAt).toBe(at(0));
    expect(list.slots[0].localStart).toContain('09:00:00+09:00');
    for (const q of [
      { date: '2027-02-30', type: 'video' },
      { date: day, type: 'video', timezone: 'XX/Invalid' },
    ])
      await get('/doctors/' + doc.id + '/slots', patients[0])
        .query(q)
        .expect(400);
  });
  it('admits one of five patients for the same slot and removes it from availability', async () => {
    const responses = await Promise.all(patients.map((p) => create(p, at(1))));
    expect(responses.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
    expect(
      await db.consultation.count({ where: { doctorId: doc.id, scheduledAt: new Date(at(1)) } }),
    ).toBe(1);
    const list = (await slots(patients[1]).expect(200)).body as AvailabilityDto;
    expect(list.slots.map((s) => s.scheduledAt)).not.toContain(at(1));
  });
  it('replays a simultaneous idempotent clinic request and snapshots a decimal payment boundary', async () => {
    const p = patients[0],
      key = randomUUID(),
      extra = { type: 'clinic' };
    const results = await Promise.all([create(p, at(2), key, extra), create(p, at(2), key, extra)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
    const first = results[0].body as BookingReceipt;
    expect(first.payment).toEqual({
      appointmentId: first.appointment.id,
      patientId: p.id,
      doctorId: doc.id,
      currency: 'EGP',
      amount: '398.41',
      state: 'pending_payment',
    });
    expect(
      await db.auditLog.count({
        where: { targetId: first.appointment.id, action: 'appointment.created' },
      }),
    ).toBe(1);
    await create(p, at(3), key, extra).expect(409);
  });
  it('rejects forged financial fields, status, role and invalid times', async () => {
    const p = patients[0];
    await request(server)
      .get(prefix + '/consultations')
      .expect(401);
    for (const fields of [
      { type: 'chat' },
      { feeEgp: '0.01' },
      { status: 'scheduled' },
      { paid: true },
      { patientId: patients[2].id },
      { holdExpiresAt: at(22) },
    ])
      await create(p, at(3), randomUUID(), fields).expect(400);
    await create(admin, at(3)).expect(403);
    await create(doc, at(3)).expect(403);
    await create(p, '2000-01-01T00:00Z').expect(400);
    await create(p, at(3, 10)).expect(409);
    await post('/consultations', p)
      .send({ doctorId: doc.id, type: 'clinic', scheduledAt: at(3) })
      .expect(400);
  });
  it('revalidates verification, account, email, Pro period and supported type', async () => {
    const p = patients[2];
    await db.doctorProfile.update({
      where: { userId: doc.id },
      data: { verificationStatus: 'pending', clinicAddress: null },
    });
    try {
      await create(p, at(4)).expect(404);
      await db.doctorProfile.update({
        where: { userId: doc.id },
        data: { verificationStatus: 'verified' },
      });
      await create(p, at(4), randomUUID(), { type: 'clinic' }).expect(404);
      await db.user.update({ where: { id: doc.id }, data: { status: 'suspended' } });
      await create(p, at(4)).expect(404);
      await db.user.update({
        where: { id: doc.id },
        data: { status: 'active', emailVerifiedAt: null },
      });
      await create(p, at(4)).expect(404);
      await db.user.update({ where: { id: doc.id }, data: { emailVerifiedAt: new Date() } });
      await db.subscription.update({
        where: { id: subscriptionId },
        data: { currentPeriodStart: new Date(Date.now() + 600000) },
      });
      await create(p, at(4)).expect(404);
      await db.user.update({ where: { id: p.id }, data: { status: 'suspended' } });
      const denied = await create(p, at(4));
      expect([401, 403]).toContain(denied.status);
    } finally {
      await db.user.updateMany({
        where: { id: { in: [doc.id, p.id] } },
        data: { status: 'active', emailVerifiedAt: new Date() },
      });
      await db.doctorProfile.update({
        where: { userId: doc.id },
        data: { verificationStatus: 'verified', clinicAddress: 'Synthetic clinic' },
      });
      await db.subscription.update({
        where: { id: subscriptionId },
        data: { currentPeriodStart: new Date(Date.now() - 3600000) },
      });
    }
  });
  it('keeps the old booking after a collision and accepts only one concurrent move', async () => {
    const p = patients[1];
    const { appointment } = (await create(p, at(5)).expect(201)).body as BookingReceipt;
    await create(patients[3], at(6)).expect(201);
    await move(appointment.id, p, at(6)).expect(409);
    await move(appointment.id, patients[2], at(7)).expect(404);
    expect((await get('/consultations/' + appointment.id, p).expect(200)).body).toMatchObject({
      version: 0,
      scheduledAt: at(5),
    });
    await db.doctorProfile.update({
      where: { userId: doc.id },
      data: { videoFeeEgp: '500.99', sessionDurationMin: 15 },
    });
    try {
      const results = await Promise.all([
        move(appointment.id, p, at(7)),
        move(appointment.id, p, at(8)),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect(results.find((r) => r.status === 200)?.body).toMatchObject({
        version: 1,
        durationMin: 30,
        feeEgp: '213.27',
        additionalFeeEgp: '0.00',
        holdExpiresAt: appointment.holdExpiresAt,
      });
      expect((await get('/consultations/' + appointment.id, p)).body).toMatchObject({
        previousScheduledAt: at(5),
      });
      expect(
        await db.auditLog.count({
          where: { targetId: appointment.id, action: 'appointment.rescheduled' },
        }),
      ).toBe(1);
    } finally {
      await db.doctorProfile.update({
        where: { userId: doc.id },
        data: { videoFeeEgp: '213.27', sessionDurationMin: 30 },
      });
    }
  });
  it('serializes cancellation and rebooking and preserves the cancelling actor', async () => {
    const p = patients[2],
      { appointment } = (await create(p, at(9)).expect(201)).body as BookingReceipt;
    await cancel(appointment.id, patients[0]).expect(404);
    const [removed, rebooked] = await Promise.all([
      cancel(appointment.id, doc),
      create(patients[1], at(9)),
    ]);
    expect(removed.status).toBe(200);
    expect([201, 409]).toContain(rebooked.status);
    if (rebooked.status === 409) await create(patients[1], at(9)).expect(201);
    await cancel(appointment.id, p, 1).expect(409);
    await move(appointment.id, p, at(10), 1).expect(409);
    expect(
      await db.consultation.count({
        where: { doctorId: doc.id, status: 'pending_payment', scheduledAt: new Date(at(9)) },
      }),
    ).toBe(1);
    expect(
      await db.auditLog.findFirst({
        where: { targetId: appointment.id, action: 'appointment.cancelled' },
      }),
    ).toMatchObject({
      actorId: doc.id,
      actorRole: 'doctor',
      metadata: { previousStatus: 'pending_payment', cancellationWindow: 'free_window' },
    });
  });
  it('preserves participant history after eligibility loss and enforces scoped pagination', async () => {
    const p = patients[4],
      { appointment } = (await create(p, at(11)).expect(201)).body as BookingReceipt;
    await db.subscription.update({ where: { id: subscriptionId }, data: { status: 'expired' } });
    try {
      await move(appointment.id, p, at(12)).expect(404);
      await get('/consultations/' + appointment.id, doc).expect(200);
      const history = (await get('/consultations?timeframe=upcoming&limit=1', p).expect(200))
        .body as AppointmentPage;
      expect(history.items).toHaveLength(1);
      expect(history.items[0].patientId).toBe(p.id);
      await get('/consultations/' + appointment.id, otherDoctor).expect(404);
      await get('/consultations/' + appointment.id, patients[0]).expect(404);
      await get('/consultations/' + appointment.id, admin).expect(403);
      await cancel(appointment.id, p).expect(200);
      const past = (await get('/consultations?timeframe=past&status=canceled', doc).expect(200))
        .body as AppointmentPage;
      expect(past.items.map((x) => x.id)).toContain(appointment.id);
    } finally {
      await db.subscription.update({ where: { id: subscriptionId }, data: { status: 'active' } });
    }
  });
  it('associates only an owned live scan and reevaluates doctor and report access on cancellation', async () => {
    const p = patients[0],
      scan = await db.nailScan.create({ data: { patientId: p.id } });
    const time = at(13);
    await create(patients[1], time, randomUUID(), { scanId: scan.id }).expect(404);
    const { appointment } = (
      await create(p, time, randomUUID(), {
        scanId: scan.id,
        reason: 'Synthetic private information',
      }).expect(201)
    ).body as BookingReceipt;
    const path = '/consultations/' + appointment.id;
    expect((await get(path, p)).body).toMatchObject({ scanId: scan.id });
    expect((await get(path, doc)).body as AppointmentDetail).toMatchObject({
      scanId: null,
      reason: null,
    });
    await get('/scans/' + scan.id, doc).expect(404);
    await get('/scans/' + scan.id + '/pdf', p).expect(403);
    await db.consultation.update({ where: { id: appointment.id }, data: { status: 'scheduled' } });
    await verifiedTestPayment(db, appointment.id);
    expect((await get(path, doc)).body).toMatchObject({ scanId: scan.id, reason: null });
    await cancel(appointment.id, p).expect(200);
    await get('/scans/' + scan.id, doc).expect(404);
    expect((await get(path, doc)).body).toMatchObject({ scanId: null });
    await db.nailScan.update({ where: { id: scan.id }, data: { deletedAt: new Date() } });
    await create(p, at(14), randomUUID(), { scanId: scan.id }).expect(404);
    const journal = await db.auditLog.findMany({ where: { targetId: appointment.id } });
    expect(JSON.stringify(journal)).not.toContain('Synthetic private information');
  });
});
