import { randomUUID } from 'node:crypto';
import type { INestApplicationContext } from '@nestjs/common';
import { JwtAuthGuard } from '../src/common/guards/jwt-auth.guard';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TokenSessionService } from '../src/modules/auth/token-session.service';
import { verifiedTestPayment } from './consultation-fixtures';
import type { AuthenticatedUser } from '../src/common/interfaces/authenticated-user.interface';
import type { Consultation } from '@prisma/client';
type TestActor = { actor: AuthenticatedUser; token: string };
interface Fixture {
  db: PrismaService;
  patient: TestActor;
  doctor: TestActor;
  outsider: TestActor;
  visit: Consultation;
  cleanup: () => Promise<void>;
}
export function chatIsolation(): void {
  if (
    new URL(process.env.TEST_DATABASE_URL ?? '').pathname !== '/naillix_test' ||
    new URL(process.env.TEST_REDIS_URL ?? '').pathname !== '/1' ||
    !process.env.TEST_S3_BUCKET ||
    process.env.S3_BUCKET === process.env.TEST_S3_BUCKET
  )
    throw Error('Isolated services required');
}
export async function chatFixture(app: INestApplicationContext): Promise<Fixture> {
  chatIsolation();
  const db = app.get(PrismaService);
  async function actor(role: 'patient' | 'doctor'): Promise<TestActor> {
    const user = await db.user.create({
      data: {
        role,
        email: randomUUID() + '@naillix.test',
        fullName: 'Synthetic ' + role,
        emailVerifiedAt: new Date(),
      },
    });
    const { accessToken: token } = await app
      .get(TokenSessionService)
      .createSessionAndTokens(user, false, {});
    return { actor: await app.get(JwtAuthGuard).authenticate(token), token };
  }
  const patient = await actor('patient'),
    doctor = await actor('doctor'),
    outsider = await actor('patient');
  const ids = [patient, doctor, outsider].map((p) => p.actor.id);
  const plan = await db.plan.create({
    data: {
      nameEn: 'Synthetic',
      nameAr: 'Synthetic',
      code: 'naillix_pro_' + randomUUID().slice(0, 8),
      targetRole: 'doctor',
      billingInterval: 'monthly',
      priceEgp: 1,
    },
  });
  await db.doctorProfile.create({
    data: { userId: doctor.actor.id, specialty: 'Synthetic', verificationStatus: 'verified' },
  });
  await db.subscription.create({
    data: {
      userId: doctor.actor.id,
      planId: plan.id,
      planCode: plan.code,
      status: 'active',
      currentPeriodStart: new Date(Date.now() - 60000),
      currentPeriodEnd: new Date(Date.now() + 3600000),
    },
  });
  const visit = await db.consultation.create({
    data: {
      patientId: patient.actor.id,
      doctorId: doctor.actor.id,
      type: 'chat',
      status: 'scheduled',
      scheduledAt: new Date(Date.now() - 60000),
      feeEgp: 200,
    },
  });
  await verifiedTestPayment(db, visit.id);
  async function cleanup(): Promise<void> {
    await db.auditLog.deleteMany({ where: { actorId: { in: ids } } });
    await db.conversation.deleteMany({ where: { doctorId: doctor.actor.id } });
    await db.payment.deleteMany({ where: { userId: patient.actor.id } });
    await db.consultation.deleteMany({ where: { id: visit.id } });
    await db.subscription.deleteMany({ where: { planId: plan.id } });
    await db.plan.delete({ where: { id: plan.id } });
    await db.user.deleteMany({ where: { id: { in: ids } } });
  }
  return { db, patient, doctor, outsider, visit, cleanup };
}
