import { Consultation } from '@prisma/client';
import { requireWindow, requirePending } from './consultation-policy';
const at = new Date('2027-01-05T12:00:00Z');
const visit = {
  scheduledAt: at,
  status: 'scheduled',
  type: 'video',
  durationMin: 30,
} as Consultation;
describe('Consultation time and state', () => {
  it('opens video admission exactly five minutes before the visit', () => {
    expect(() => requireWindow(visit, new Date(+at - 300001), true)).toThrow();
    expect(() => requireWindow(visit, new Date(+at - 300000), true)).not.toThrow();
  });
  it('starts clinical work at the scheduled instant and closes admission at booked end', () => {
    expect(() => requireWindow(visit, new Date(+at - 1), false)).toThrow();
    requireWindow(visit, at, false);
    expect(() => requireWindow(visit, new Date(+at + 1800000), true)).toThrow();
  });
  it.each(['pending_payment', 'pending', 'canceled', 'declined', 'completed'] as const)(
    'rejects %s for room entry',
    (status) => expect(() => requireWindow({ ...visit, status }, at, true)).toThrow(),
  );
  it('requires a pending request for acceptance and a video type for signaling', () => {
    expect(() => requirePending(visit)).toThrow();
    requirePending({ ...visit, status: 'pending' });
    expect(() => requireWindow({ ...visit, type: 'clinic' }, at, true)).toThrow();
  });
});
