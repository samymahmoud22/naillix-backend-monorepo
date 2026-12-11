import { dayBounds, localDate, availableSlots, instant, WeeklyWindow } from './schedule';
import { canChange, cancellationWindow } from './booking-policy';
const clock = (s: string): Date => new Date('1970-01-01T' + s + ':00Z');
const window = (from: string, to: string): WeeklyWindow => ({
  dayOfWeek: 0,
  startTime: clock(from),
  endTime: clock(to),
  isAvailable: true,
});
const includes = (date: string, from: string, to: string): string[] =>
  availableSlots(date, 'America/New_York', [window(from, to)], 30, [], new Date(0)).map((d) =>
    d.toISOString().slice(11, 16),
  );
describe('Appointment calendar and policy', () => {
  it('skips nonexistent wall time during spring forward', () => {
    expect(includes('2027-03-14', '01:00', '04:00')).toEqual(['06:00', '06:30', '07:00', '07:30']);
  });
  it('returns both real occurrences of a folded hour', () => {
    expect(includes('2027-11-07', '01:00', '02:00')).toEqual(['05:00', '05:30', '06:00', '06:30']);
  });
  it('distinguishes the patient and doctor calendar date', () => {
    const at = instant('2027-03-14T00:30:00+09:00');
    expect(localDate(at, 'Asia/Tokyo')).toBe('2027-03-14');
    expect(localDate(at, 'America/New_York')).toBe('2027-03-13');
  });
  it.each([
    ['2027-02-29', 'UTC'],
    ['2027-00-01', 'UTC'],
    ['2027-03-14', 'Fake/City'],
    ['2027-03-14', '+03:00'],
  ])('rejects invalid date/zone %s %s', (day, zone) => {
    expect(() => dayBounds(day, zone)).toThrow();
  });
  it('requires unambiguous offset timestamps', () => {
    expect(() => instant('2027-11-07T01:00')).toThrow();
    expect(+instant('2027-11-07T01:00-05:00') - +instant('2027-11-07T01:00-04:00')).toBe(3600000);
  });
  it('accounts for previous-day overlaps and allows end-to-start adjacency', () => {
    expect(
      availableSlots(
        '2027-03-14',
        'UTC',
        [window('00:00', '01:00')],
        30,
        [{ scheduledAt: instant('2027-03-13T23:45Z'), durationMin: 45 }],
        new Date(0),
      ),
    ).toEqual([instant('2027-03-14T00:30Z')]);
  });
  it('excludes elapsed slots and closed windows', () => {
    expect(
      availableSlots(
        '2027-03-14',
        'UTC',
        [window('09:00', '10:00'), { ...window('11:00', '12:00'), isAvailable: false }],
        30,
        [],
        instant('2027-03-14T09:00Z'),
      ),
    ).toEqual([instant('2027-03-14T09:30Z')]);
  });
  it('preserves the original duration across adjacent windows when the grid changes', () => {
    expect(
      availableSlots(
        '2027-03-14',
        'UTC',
        [window('09:00', '09:30'), window('09:30', '10:00')],
        45,
        [],
        new Date(0),
        15,
      ),
    ).toHaveLength(2);
  });
  it.each(['canceled', 'completed', 'declined'] as const)(
    'protects terminal state %s',
    (status) => {
      expect(() =>
        canChange(
          { status, type: 'video', scheduledAt: new Date(1000), holdExpiresAt: null },
          new Date(0),
        ),
      ).toThrow();
    },
  );
  it('rejects expired holds and classifies the exact two-hour cancellation threshold', () => {
    expect(() =>
      canChange(
        {
          status: 'pending_payment',
          type: 'clinic',
          scheduledAt: new Date(1000),
          holdExpiresAt: new Date(1),
        },
        new Date(1),
      ),
    ).toThrow();
    expect(cancellationWindow(new Date(7200000), new Date(0))).toBe('free_window');
    expect(cancellationWindow(new Date(7199999), new Date(0))).toBe('policy_pending');
  });
});
