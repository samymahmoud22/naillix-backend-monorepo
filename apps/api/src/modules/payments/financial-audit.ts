import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
export async function financialEvent(
  tx: Prisma.TransactionClient,
  action: string,
  targetId: string | null,
  metadata: Prisma.InputJsonObject = {},
  actorId?: string,
  dedup?: string,
): Promise<void> {
  const data = { targetType: 'payment', targetId, action, metadata, actorId };
  if (dedup) {
    const id = createHash('sha256')
      .update(JSON.stringify([action, targetId, dedup]))
      .digest('hex')
      .slice(0, 32);
    await tx.auditLog.createMany({ data: [{ ...data, id }], skipDuplicates: true });
  } else await tx.auditLog.create({ data });
}
export async function lockPayment(tx: Prisma.TransactionClient, id: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM payments WHERE id=${id}::uuid FOR UPDATE`;
}
export async function lockOwner(tx: Prisma.TransactionClient, id: string): Promise<void> {
  // Serialize requests from one actor while permitting foreign-key checks in audit writes.
  await tx.$queryRaw`SELECT id FROM users WHERE id=${id}::uuid FOR NO KEY UPDATE`;
}

export async function requireFinancialAdmin(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<void> {
  const admin = await tx.user.findFirst({
    where: { id, role: 'admin', status: 'active', deletedAt: null, emailVerifiedAt: { not: null } },
    select: { id: true },
  });
  if (!admin) throw new ForbiddenException();
}
