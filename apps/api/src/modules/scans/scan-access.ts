import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { verifiedPayment } from '../consultations/consultation-policy';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';

export abstract class ReportEntitlements {
  abstract canRead(patientId: string, unlocked: boolean): Promise<boolean>;
}
@Injectable()
export class ScanAccess extends ReportEntitlements {
  constructor(private readonly db: PrismaService) {
    super();
  }
  private async subscribed(
    id: string,
    plan: 'plus' | 'pro',
    db: Prisma.TransactionClient = this.db,
  ): Promise<boolean> {
    const now = new Date();
    return !!(await db.subscription.findFirst({
      where: {
        userId: id,
        planCode: { in: [`naillix_${plan}_monthly`, `naillix_${plan}_yearly`] },
        status: { in: ['active', 'canceled'] },
        currentPeriodStart: { lte: now },
        currentPeriodEnd: { gt: now },
      },
      select: { id: true },
    }));
  }
  async canRead(id: string, unlocked: boolean): Promise<boolean> {
    return unlocked || this.subscribed(id, 'plus');
  }
  async scope(
    actor: AuthenticatedUser,
    scanId: string,
    db: Prisma.TransactionClient = this.db,
  ): Promise<Prisma.NailScanWhereInput> {
    if (actor.role === 'patient') return { patientId: actor.id };
    if (
      actor.role === 'doctor' &&
      actor.doctorVerificationStatus === 'verified' &&
      (await this.subscribed(actor.id, 'pro', db))
    ) {
      const owner = await db.nailScan.findUnique({
        where: { id: scanId },
        select: { patientId: true },
      });
      if (!owner) return { id: { in: [] } };
      const paid = await db.$queryRaw<
        { id: string }[]
      >`SELECT c.id FROM consultations c JOIN payments p ON ${verifiedPayment}
       WHERE c.scan_id=${scanId}::uuid AND c.patient_id=${owner.patientId}::uuid AND c.doctor_id=${actor.id}::uuid AND c.status IN ('pending','scheduled','completed')`;
      return {
        patientId: owner.patientId,
        OR: [
          {
            consultations: {
              some: {
                patientId: owner.patientId,
                doctorId: actor.id,
                id: { in: paid.map((c) => c.id) },
                status: { in: ['pending', 'scheduled', 'completed'] },
              },
            },
          },
          { reviews: { some: { doctorId: actor.id } } },
        ],
      };
    }
    return { id: { in: [] } };
  }
}
