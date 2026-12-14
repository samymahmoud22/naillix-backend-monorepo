import { fee, money, CommissionPolicy } from './commission-policy';
import { ConfigService } from '@nestjs/config';
import { cycle, transition } from './settlement-policy';
import { validIban } from './bank.service';
import { DisabledPayoutProvider } from './payout-provider';
describe('Settlement policy', () => {
  it.each([
    ['0.04', 1000, '0.00'],
    ['0.05', 1000, '0.01'],
    ['123.45', 1000, '12.35'],
    ['99999999.99', 0, '0.00'],
    ['123.45', 10000, '123.45'],
  ] as const)('rounds %s at %d basis points half up per earning', (amount, rate, expected) => {
    expect(fee(money(amount), rate).toFixed(2)).toBe(expected);
  });
  it.each([-1, 1.1, 10001])('rejects an invalid rate %d', (r) =>
    expect(() => fee(money(1), r)).toThrow(),
  );
  it('requires explicit approval including for zero', () => {
    expect(
      new CommissionPolicy(new ConfigService({ APPROVED_COMMISSION: '' })).snapshot(new Date()),
    ).toBeNull();
    const policy = new CommissionPolicy(
      new ConfigService({ APPROVED_COMMISSION: 'test:0:2026-01-01T00:00:00Z' }),
    );
    expect(policy.snapshot(new Date('2025-01-01'))).toBeNull();
    expect(policy.snapshot(new Date('2026-01-01'))?.rateBps).toBe(0);
  });
  it('uses the Tuesday cutoff inclusively and retries on Wednesday', () => {
    const c = cycle(new Date('2026-12-15T07:00:00Z'), 'Africa/Cairo', '09:00');
    expect(c.day.toISOString().slice(0, 10)).toBe('2026-12-15');
    expect(c.retry.toISOString()).toBe('2026-12-16T07:00:00.000Z');
    expect(cycle(new Date(+c.cutoff - 1), 'Africa/Cairo', '09:00').next).toEqual(c.cutoff);
  });
  it('preserves wall time across DST', () => {
    const c = cycle(new Date('2026-03-04'), 'America/New_York', '09:00');
    expect(+c.next - +c.cutoff).toBe(167 * 3600000);
  });
  it.each([
    ['paid', 'pending'],
    ['failed', 'paid'],
    ['review', 'processing'],
    ['processing', 'processing'],
    ['pending', 'paid'],
  ] as const)('rejects %s to %s', (a, b) => expect(() => transition(a, b)).toThrow());
  it('rejects malformed or bad-checksum bank identifiers', () => {
    expect(validIban('EG00' + '0'.repeat(25))).toBe(false);
    expect(validIban('EG')).toBe(false);
  });
  it('cannot activate the default payout port', () => {
    const port = new DisabledPayoutProvider();
    expect(port.enabled).toBe(false);
    expect(() => port.submit()).toThrow('PENDING_PROVIDER_CONFIGURATION');
  });
});
