import { dateSchema } from '@thrustq/shared';

// A cursor carries the sort key of the last row as the database wrote it, and the next page casts it back. A key that
// only has the right shape (`2026-13-45`) would fail that cast and answer 500, so the values are checked too.

/** `created_at::text`: the database's own form, at most microseconds, with the zone. */
const TIMESTAMP =
  /^([0-9]{4}-[0-9]{2}-[0-9]{2}) ([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.[0-9]{1,6})?(?:[+-]([0-9]{2})(?::?([0-9]{2}))?)?$/;

/** A day that exists, from year 1. */
export const isDateKey = (text: string): boolean => dateSchema.safeParse(text).success;

/** A moment that exists. PostgreSQL takes a zone up to 15:59 either way. */
export function isTimestampKey(text: string): boolean {
  const match = TIMESTAMP.exec(text);
  if (!match) return false;
  const [hour = 0, minute = 0, second = 0, zoneHour = 0, zoneMinute = 0] = match
    .slice(2)
    .map((part) => Number(part ?? 0));
  return isDateKey(match[1] ?? '') && hour < 24 && minute < 60 && second < 60 && zoneHour < 16 && zoneMinute < 60;
}
