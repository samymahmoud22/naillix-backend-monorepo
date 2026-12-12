import { Prisma } from '@prisma/client';
import { minor, verifyCallback } from './payment-policy';
import { checkoutInput, refundInput } from './payment.dto';
import { randomUUID } from 'node:crypto';
describe('Payment boundaries', () => {
  it.each([
    ['0.01', 1],
    ['123.45', 12345],
    ['21474836.47', 2147483647],
  ])('converts %s exactly', (input, expected) =>
    expect(minor(new Prisma.Decimal(input))).toBe(expected),
  );
  it.each(['0', '-1', '0.001', '21474836.48'])('rejects unsupported amount %s', (v) =>
    expect(() => minor(new Prisma.Decimal(v))).toThrow(),
  );
  it.each([null, {}, { type: 'TOKEN', obj: {} }])('rejects malformed signed payloads', (v) =>
    expect(() => verifyCallback(v, '0'.repeat(128), 'synthetic')).toThrow(),
  );
  it.each([0, 0.01, -1, 2147483648])('rejects invalid refund minor amount %s', (v) =>
    expect(refundInput.safeParse({ amountMinor: v, requestKey: randomUUID() }).success).toBe(false),
  );
  it.each(['price', 'currency', 'userId', 'status'])('rejects a client %s override', (k) =>
    expect(
      checkoutInput.safeParse({
        consultationId: randomUUID(),
        method: 'bank_card',
        requestKey: randomUUID(),
        [k]: 1,
      }).success,
    ).toBe(false),
  );
});
