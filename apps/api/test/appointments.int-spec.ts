import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { Test, TestingModule } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { BookingExpiry } from '../src/modules/appointments/booking-expiry';
import { recordBookingEvent } from '../src/modules/appointments/booking-events';

describe('PostgreSQL booking invariants', () => {
  let module: TestingModule, db: PrismaService, doctorId: string, patientId: string;
  const ids: string[] = [];
  const base = Date.now() + 86400000 * 15;
  const data = (minute: number): Prisma.ConsultationUncheckedCreateInput => ({
    doctorId,
    patientId,
    type: 'video' as const,
    status: 'scheduled' as const,
    scheduledAt: new Date(base + minute * 60000),
    feeEgp: '222.35',
    durationMin: 30,
  });
  beforeAll(async () => {
    if (new URL(process.env.TEST_DATABASE_URL ?? '').pathname !== '/naillix_test')
      throw Error('Test database required');
    module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    db = module.get(PrismaService);
    for (const role of ['doctor', 'patient'] as const) {
      const row = await db.user.create({
        data: { role, email: randomUUID() + '@naillix.test', fullName: 'Synthetic interval test' },
      });
      ids.push(row.id);
    }
    [doctorId, patientId] = ids;
  });
  afterAll(async () => {
    if (db) {
      const rows = await db.consultation.findMany({
        where: { doctorId: { in: ids } },
        select: { id: true },
      });
      await db.auditLog.deleteMany({
        where: { targetType: 'consultation', targetId: { in: rows.map((r) => r.id) } },
      });
      await db.consultation.deleteMany({ where: { doctorId: { in: ids } } });
      await db.user.deleteMany({ where: { id: { in: ids } } });
    }
    await module?.close();
  });
  it('allows exactly one of five staggered overlapping direct writers', async () => {
    const results = await Promise.allSettled(
      [0, 1, 2, 3, 4].map((m) => db.consultation.create({ data: data(m) })),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of results)
      if (r.status === 'rejected') expect(String(r.reason)).toContain('ex_doctor_active_interval');
  });
  it('accepts adjacent active records and a terminal record sharing their interval', async () => {
    await db.consultation.create({ data: data(100) });
    await db.consultation.create({ data: data(130) });
    await db.consultation.create({ data: { ...data(105), status: 'completed' } });
  });
  it('recovers missed expiry once and ignores stale jobs after a state change', async () => {
    const expiry = module.get(BookingExpiry);
    const hold = await db.consultation.create({
      data: {
        ...data(200),
        status: 'pending_payment',
        holdExpiresAt: new Date(base - 20 * 86400000),
      },
    });
    await Promise.all([expiry.recover(), expiry.expire(hold.id)]);
    expect(await db.consultation.findUnique({ where: { id: hold.id } })).toMatchObject({
      status: 'canceled',
      bookingVersion: 1,
    });
    expect(
      await db.auditLog.count({ where: { targetId: hold.id, action: 'appointment.cancelled' } }),
    ).toBe(1);
    const scheduled = await db.consultation.create({ data: data(200) });
    await expiry.expire(scheduled.id);
    expect(await db.consultation.findUnique({ where: { id: scheduled.id } })).toMatchObject({
      status: 'scheduled',
      bookingVersion: 0,
    });
  });
  it('rolls the appointment and its journal entry back together', async () => {
    const id = randomUUID();
    await expect(
      db.$transaction(async (tx) => {
        await tx.consultation.create({ data: { id, ...data(300) } });
        await recordBookingEvent(tx, id, 'appointment.created', null, {});
        throw Error('synthetic abort');
      }),
    ).rejects.toThrow('synthetic abort');
    expect(await db.consultation.count({ where: { id } })).toBe(0);
    expect(await db.auditLog.count({ where: { targetId: id } })).toBe(0);
  });
});
