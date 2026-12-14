import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
export const money = (v: Prisma.Decimal.Value): Prisma.Decimal => new Prisma.Decimal(v);
export function fee(gross: Prisma.Decimal, bps: number): Prisma.Decimal {
  if (!Number.isInteger(bps) || bps < 0 || bps > 10000 || gross.isNegative() || gross.dp() > 2)
    throw new RangeError('Invalid financial input');
  return gross.mul(bps).div(10000).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}
@Injectable()
export class CommissionPolicy {
  constructor(private config: ConfigService) {}
  snapshot(at: Date): { rateBps: number; policy: string } | null {
    const value = this.config.get<string>('APPROVED_COMMISSION');
    if (!value) return null;
    const [policy, rate, ...effective] = value.split(':');
    const from = new Date(effective.join(':'));
    if (!Number.isFinite(+from) || from > at) return null;
    return { policy, rateBps: Number(rate) };
  }
}
