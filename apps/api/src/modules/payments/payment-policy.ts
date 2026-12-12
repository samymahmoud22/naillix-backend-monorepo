import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
export function minor(amount: Prisma.Decimal): number {
  const cents = amount.mul(100);
  if (!cents.isInteger() || cents.lte(0) || cents.gt(2147483647))
    throw new BadRequestException('Unsupported payment amount');
  return cents.toNumber();
}
const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const signed = z.object({
  amount_cents: z.number().int().nonnegative(),
  created_at: z.string().min(1),
  currency: z.string().length(3),
  error_occured: z.boolean(),
  has_parent_transaction: z.boolean(),
  id,
  integration_id: id,
  is_3d_secure: z.boolean(),
  is_auth: z.boolean(),
  is_capture: z.boolean(),
  is_refunded: z.boolean(),
  is_standalone_payment: z.boolean(),
  is_voided: z.boolean(),
  order: z.object({ id }),
  owner: id,
  pending: z.boolean(),
  source_data: z.object({ pan: z.string(), sub_type: z.string(), type: z.string() }),
  success: z.boolean(),
});
export const transaction = signed.extend({
  parent_transaction: id.nullable().optional(),
  is_live: z.boolean(),
  is_void: z.boolean(),
  is_refund: z.boolean(),
  refunded_amount_cents: z.number().int().nonnegative().nullable(),
  order: z.object({ id, merchant: z.object({ id }), merchant_order_id: z.string().nullable() }),
});
export type Transaction = z.output<typeof transaction>;
export function verifyCallback(
  payload: unknown,
  signature: unknown,
  secret: string | undefined,
): { transactionId: string; orderId: string; owner: number } {
  const result = z.object({ type: z.literal('TRANSACTION'), obj: signed }).safeParse(payload);
  if (
    !secret ||
    !result.success ||
    typeof signature !== 'string' ||
    !/^[a-f\d]{128}$/i.test(signature)
  )
    throw new UnauthorizedException('Invalid payment callback');
  const t = result.data.obj;
  const values = [
    t.amount_cents,
    t.created_at,
    t.currency,
    t.error_occured,
    t.has_parent_transaction,
    t.id,
    t.integration_id,
    t.is_3d_secure,
    t.is_auth,
    t.is_capture,
    t.is_refunded,
    t.is_standalone_payment,
    t.is_voided,
    t.order.id,
    t.owner,
    t.pending,
    t.source_data.pan,
    t.source_data.sub_type,
    t.source_data.type,
    t.success,
  ];
  const expected = createHmac('sha512', secret).update(values.join('')).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, 'hex')))
    throw new UnauthorizedException('Invalid payment callback');
  return { transactionId: String(t.id), orderId: String(t.order.id), owner: t.owner };
}
