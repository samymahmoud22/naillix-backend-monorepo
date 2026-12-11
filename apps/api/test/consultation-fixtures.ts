import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
// This fixture is confined to the test tree. Production payment verification belongs to Phase 11.
export async function verifiedTestPayment(
  db: PrismaClient,
  id: string,
  verifiedAt = new Date(),
): Promise<void> {
  if (new URL(process.env.TEST_DATABASE_URL ?? '').pathname !== '/naillix_test')
    throw Error('Isolated test database required');
  const c = await db.consultation.findUniqueOrThrow({ where: { id } });
  await db.payment.create({
    data: {
      userId: c.patientId,
      entityType: 'consultation',
      entityId: id,
      amountEgp: c.feeEgp,
      method: 'bank_card',
      referenceCode: randomUUID(),
      provider: 'synthetic',
      providerTxnId: randomUUID(),
      status: 'successful',
      verifiedAt,
    },
  });
}
