import { periodEnd, planMatches } from './subscription-policy';
describe('Subscription policy', () => {
  it.each([
    ['2024-01-31', '2024-02-29'],
    ['2025-01-31', '2025-02-28'],
    ['2025-03-31', '2025-04-30'],
    ['2026-12-28', '2027-01-28'],
  ])('clamps UTC monthly period from %s', (start, end) => {
    const d = new Date(start + 'T16:17:18.123Z');
    expect(periodEnd(d, 'monthly').toISOString()).toBe(end + 'T16:17:18.123Z');
    expect(d.toISOString().slice(0, 10)).toBe(start);
  });
  it('clamps leap-day yearly renewal', () =>
    expect(periodEnd(new Date('2024-02-29'), 'yearly').toISOString()).toBe(
      '2025-02-28T00:00:00.000Z',
    ));
  it('rejects one-off reports', () => expect(() => periodEnd(new Date(), 'one_time')).toThrow());
  it.each(['monthly', 'yearly'] as const)(
    'matches the %s family only for the target role',
    (billingInterval) => {
      const plan = {
        billingInterval,
        code: 'naillix_plus_' + billingInterval,
        targetRole: 'patient' as const,
      };
      expect(planMatches(plan, 'patient')).toBe(true);
      expect(planMatches(plan, 'doctor')).toBe(false);
      expect(planMatches({ ...plan, targetRole: 'doctor' }, 'doctor')).toBe(false);
    },
  );
});
