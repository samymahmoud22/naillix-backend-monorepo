import type { Prisma } from '@prisma/client';
import { ConflictException, Injectable, NotFoundException, StreamableFile } from '@nestjs/common';
import { PDFDocument } from 'pdf-lib';
import { PrismaService } from '../../common/prisma/prisma.service';
import { lockOwner } from './financial-audit';
import type { HistoryInput } from './payment.dto';
const receipt = {
  id: true,
  invoiceNumber: true,
  createdAt: true,
  payment: {
    select: {
      referenceCode: true,
      amountEgp: true,
      refundedAmountEgp: true,
      status: true,
      method: true,
      entityType: true,
    },
  },
} as const;
const methodDisplay = {
  id: true,
  cardBrand: true,
  last4: true,
  expiryMonth: true,
  expiryYear: true,
  isDefault: true,
} as const;
export type Receipt = Prisma.InvoiceGetPayload<{ select: typeof receipt }>;
export type MethodDisplay = Prisma.PaymentMethodRecordGetPayload<{ select: typeof methodDisplay }>;
@Injectable()
export class BillingService {
  constructor(private db: PrismaService) {}
  invoices(userId: string, q: HistoryInput): Promise<Receipt[]> {
    return this.db.invoice.findMany({
      where: { userId },
      select: receipt,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: q.limit,
      skip: (q.page - 1) * q.limit,
    });
  }
  async invoice(userId: string, id: string): Promise<Receipt> {
    const r = await this.db.invoice.findFirst({ where: { userId, id }, select: receipt });
    if (!r) throw new NotFoundException();
    return r;
  }
  async pdf(userId: string, id: string): Promise<StreamableFile> {
    const r = await this.invoice(userId, id);
    const p = r.payment;
    const doc = await PDFDocument.create();
    const page = doc.addPage();
    const lines = [
      'Naillix payment receipt',
      r.invoiceNumber,
      r.createdAt.toISOString(),
      'Payment reference: ' + p.referenceCode,
      'Purpose: ' + p.entityType,
      'Amount: EGP ' + p.amountEgp.toFixed(2),
      'Refunded: EGP ' + p.refundedAmountEgp.toFixed(2),
      'Method: ' + p.method,
      'Status: ' + p.status,
    ];
    lines.forEach((line, i) => page.drawText(line, { x: 45, y: 770 - i * 30, size: 12 }));
    return new StreamableFile(Buffer.from(await doc.save()), {
      type: 'application/pdf',
      disposition: 'attachment; filename="' + r.invoiceNumber + '.pdf"',
    });
  }
  methods(userId: string): Promise<MethodDisplay[]> {
    return this.db.paymentMethodRecord.findMany({
      where: { userId, provider: 'paymob' },
      select: methodDisplay,
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
  }
  async changeMethod(userId: string, id: string, remove: boolean): Promise<{ id: string }> {
    return this.db.$transaction(async (tx) => {
      await lockOwner(tx, userId);
      const m = await tx.paymentMethodRecord.findFirst({
        where: { id, userId, provider: 'paymob' },
      });
      if (!m) throw new NotFoundException();
      if (remove) {
        if (
          await tx.subscription.count({
            where: { paymentMethodId: id, status: { in: ['active', 'past_due'] } },
          })
        )
          throw new ConflictException('Method is in use');
        await tx.paymentMethodRecord.delete({ where: { id } });
        if (m.isDefault) {
          const next = await tx.paymentMethodRecord.findFirst({
            where: { userId, provider: 'paymob' },
            orderBy: { createdAt: 'desc' },
          });
          if (next)
            await tx.paymentMethodRecord.update({
              where: { id: next.id },
              data: { isDefault: true },
            });
        }
      } else {
        await tx.paymentMethodRecord.updateMany({
          where: { userId, isDefault: true },
          data: { isDefault: false },
        });
        await tx.paymentMethodRecord.update({ where: { id }, data: { isDefault: true } });
      }
      return { id };
    });
  }
}
