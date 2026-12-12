import { BadRequestException } from '@nestjs/common';
import { PaymentChannel, PaymentStatus } from '@prisma/client';
import { z } from 'zod';
export const checkoutInput = z.strictObject({
  consultationId: z.uuid(),
  requestKey: z.uuid(),
  method: z.enum(PaymentChannel),
});
export const refundInput = z.strictObject({
  requestKey: z.uuid(),
  amountMinor: z.number().int().positive().max(2147483647),
});
export const pageInput = z.strictObject({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export const historyInput = pageInput.extend({ status: z.enum(PaymentStatus).optional() });
export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new BadRequestException('Invalid financial request');
  return result.data;
}
export const publicPayment = {
  id: true,
  referenceCode: true,
  entityType: true,
  entityId: true,
  amountEgp: true,
  refundedAmountEgp: true,
  status: true,
  method: true,
  createdAt: true,
  updatedAt: true,
  verifiedAt: true,
  refundedAt: true,
  invoice: { select: { id: true, invoiceNumber: true } },
  refunds: {
    select: { id: true, status: true, amountMinor: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
  },
} as const;
export type CheckoutInput = z.output<typeof checkoutInput>;
export type RefundInput = z.output<typeof refundInput>;
export type HistoryInput = z.output<typeof historyInput>;
