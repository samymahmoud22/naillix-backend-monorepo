import { BadRequestException } from '@nestjs/common';
import { Temporal } from '@js-temporal/polyfill';

const MINUTE = 60000;
export type WeeklyWindow = {
  dayOfWeek: number;
  startTime: Date;
  endTime: Date;
  isAvailable: boolean;
};
export type Occupied = { scheduledAt: Date; durationMin: number };
type Interval = { start: number; end: number };

export function dayBounds(date: string, zone: string): Interval {
  try {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || /^[-+]/.test(zone)) throw new RangeError();
    const day = Temporal.PlainDate.from(date);
    return {
      start: day.toZonedDateTime(zone).epochMilliseconds,
      end: day.add({ days: 1 }).toZonedDateTime(zone).epochMilliseconds,
    };
  } catch {
    throw new BadRequestException('Expected a calendar date and a valid IANA timezone');
  }
}
export function localDate(at: Date, zone: string): string {
  try {
    return Temporal.Instant.fromEpochMilliseconds(+at)
      .toZonedDateTimeISO(zone)
      .toPlainDate()
      .toString();
  } catch {
    throw new BadRequestException('Invalid timezone or timestamp');
  }
}
export function instant(value: string): Date {
  try {
    if (
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    )
      throw new RangeError();
    return new Date(Temporal.Instant.from(value).epochMilliseconds);
  } catch {
    throw new BadRequestException('Timestamp requires an explicit UTC offset');
  }
}

// Intersect civil working hours with each constant-offset UTC segment. This includes
// both occurrences of a repeated hour and skips nonexistent spring-forward minutes.
function workingPeriods(date: string, zone: string, weekly: WeeklyWindow[]): Interval[] {
  const day = Temporal.PlainDate.from(date);
  const { start, end } = dayBounds(date, zone);
  const midnight = day.toZonedDateTime('UTC').epochMilliseconds;
  const windows = weekly.filter((w) => w.isAvailable && w.dayOfWeek === day.dayOfWeek % 7);
  const periods: Interval[] = [];
  for (let from = start; from < end;) {
    const zoned = Temporal.Instant.fromEpochMilliseconds(from).toZonedDateTimeISO(zone);
    const until = Math.min(end, zoned.getTimeZoneTransition('next')?.epochMilliseconds ?? end);
    const base = midnight - zoned.offsetNanoseconds / 1e6;
    for (const w of windows) {
      const clock = (d: Date): number => (d.getUTCHours() * 60 + d.getUTCMinutes()) * MINUTE;
      const left = Math.max(from, base + clock(w.startTime));
      const right = Math.min(until, base + clock(w.endTime));
      if (left < right) periods.push({ start: left, end: right });
    }
    from = until;
  }
  const merged: Interval[] = [];
  for (const period of periods.sort((a, b) => a.start - b.start)) {
    const prev = merged.at(-1);
    if (prev && prev.end >= period.start) prev.end = Math.max(prev.end, period.end);
    else merged.push(period);
  }
  return merged;
}

export function availableSlots(
  date: string,
  zone: string,
  weekly: WeeklyWindow[],
  duration: number,
  occupied: Occupied[],
  now: Date,
  step = duration,
): Date[] {
  if (!Number.isInteger(duration) || duration <= 0 || !Number.isInteger(step) || step <= 0)
    throw new BadRequestException('Invalid consultation duration');
  dayBounds(date, zone);
  const slots: Date[] = [];
  const length = duration * MINUTE;
  for (const range of workingPeriods(date, zone, weekly)) {
    for (let start = range.start; start + length <= range.end; start += step * MINUTE) {
      if (
        start > +now &&
        !occupied.some(
          (b) => +b.scheduledAt < start + length && +b.scheduledAt + b.durationMin * MINUTE > start,
        )
      )
        slots.push(new Date(start));
    }
  }
  return slots;
}
