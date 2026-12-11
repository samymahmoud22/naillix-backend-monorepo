import { randomUUID } from 'node:crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { requirePayment } from '../src/modules/consultations/consultation-policy';
import { verifiedTestPayment } from './consultation-fixtures';
describe('Consultation evidence in PostgreSQL', () => {
  let module: TestingModule, db: PrismaService, id: string;
  const ids: string[] = [];
  beforeAll(async () => {
    if (new URL(process.env.TEST_DATABASE_URL ?? '').pathname !== '/naillix_test')
      throw Error('Test database required');
    module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    db = module.get(PrismaService);
    for (const role of ['doctor', 'patient'] as const) {
      const u = await db.user.create({
        data: { role, email: randomUUID() + '@naillix.test', fullName: 'Synthetic' },
      });
      ids.push(u.id);
    }
    const c = await db.consultation.create({
      data: {
        doctorId: ids[0],
        patientId: ids[1],
        type: 'clinic',
        scheduledAt: new Date(),
        feeEgp: '210.55',
        status: 'scheduled',
        holdExpiresAt: new Date(Date.now() - 10000),
      },
    });
    id = c.id;
  });
  afterAll(async () => {
    if (db) {
      await db.payment.deleteMany({ where: { userId: { in: ids } } });
      await db.consultation.deleteMany({ where: { doctorId: { in: ids } } });
      await db.user.deleteMany({ where: { id: { in: ids } } });
    }
    await module?.close();
  });
  it('requires timely verified payment, exact amount, original payer and zero refunded amount', async () => {
    await expect(requirePayment(db, id)).rejects.toThrow();
    await verifiedTestPayment(db, id);
    await expect(requirePayment(db, id)).rejects.toThrow();
    const c = await db.consultation.findUniqueOrThrow({ where: { id } });
    const p = await db.payment.findFirstOrThrow({ where: { entityId: id } });
    const where = { id: p.id };
    await db.payment.update({ where, data: { verifiedAt: c.holdExpiresAt } });
    await requirePayment(db, id);
    for (const data of [
      { amountEgp: '210.54' },
      { userId: ids[0] },
      { refundedAmountEgp: '1.00' },
      { verifiedAt: null },
      { providerTxnId: null },
    ]) {
      await db.payment.update({ where, data });
      await expect(requirePayment(db, id)).rejects.toThrow();
      await db.payment.update({
        where,
        data: {
          amountEgp: c.feeEgp,
          userId: c.patientId,
          refundedAmountEgp: '0',
          verifiedAt: c.holdExpiresAt,
          providerTxnId: p.providerTxnId,
        },
      });
    }
  });
  it('enforces ticket foreign keys and unique digests', async () => {
    const ticket = {
      digest: 'f'.repeat(64),
      consultationId: id,
      participantId: ids[1],
      roomSid: 'RM_test',
      expiresAt: new Date(),
    };
    await expect(
      db.videoAdmission.create({ data: { ...ticket, consultationId: randomUUID() } }),
    ).rejects.toMatchObject({ code: 'P2003' });
    await db.videoAdmission.create({ data: ticket });
    await expect(db.videoAdmission.create({ data: ticket })).rejects.toMatchObject({
      code: 'P2002',
    });
  });
});
