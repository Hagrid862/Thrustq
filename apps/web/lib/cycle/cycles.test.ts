import type { SyncRow } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { id, rows } from '../local-db/testing';
import {
  currentCycleOf,
  cycleChangeText,
  cycleOptionLabel,
  cycleRange,
  cycleStage,
  groupCycles,
  liveCycles,
  offeredCycles,
  shortDate,
  todayOf,
} from './cycles';

const cycle = (n: number, startsOn: string, endsOn: string, name: string | null = null): SyncRow<'cycle'> => ({
  ...rows.cycle(id(`e${n}`), n),
  starts_on: startsOn,
  ends_on: endsOn,
  name,
});
const past = cycle(1, '2026-11-30', '2026-12-13');
const current = cycle(2, '2026-12-14', '2026-12-27');
const upcoming = cycle(3, '2026-12-28', '2027-01-10', 'Spring');
const TODAY = '2026-12-14';

describe('cycle stage (P1: whole days in UTC, the end day belongs to the cycle)', () => {
  it('tells past, current and upcoming apart, on the first and the last day too', () => {
    expect([past, current, upcoming].map((c) => cycleStage(c, TODAY))).toEqual(['past', 'current', 'upcoming']);
    expect(cycleStage(current, '2026-12-27')).toBe('current');
    expect(cycleStage(current, '2026-12-28')).toBe('past');
    expect(cycleStage(upcoming, '2026-12-27')).toBe('upcoming');
  });

  it('takes today from the UTC date', () => {
    expect(todayOf(Date.parse('2026-12-14T23:59:59Z'))).toBe('2026-12-14');
    expect(todayOf(Date.parse('2026-12-15T00:00:00Z'))).toBe('2026-12-15');
  });
});

describe('dates and labels', () => {
  it('writes dates short and adds the year only when it is not this one', () => {
    expect(shortDate('2026-12-14', TODAY)).toBe('Dec 14');
    expect(shortDate('2027-01-04', TODAY)).toBe('Jan 4, 2027');
    expect(cycleRange(upcoming, TODAY)).toBe('Dec 28 – Jan 10, 2027');
  });

  it('labels a cycle with its name or number, dates, and Current for the running one', () => {
    expect(cycleOptionLabel(current, TODAY)).toBe('Cycle 2 · Dec 14 – Dec 27 · Current');
    expect(cycleOptionLabel(upcoming, TODAY)).toBe('Spring · Dec 28 – Jan 10, 2027');
  });

  it('says what changed for a screen reader', () => {
    expect(cycleChangeText(upcoming)).toBe('Added to Spring');
    expect(cycleChangeText(null)).toBe('Removed from cycle');
  });
});

describe('which cycles are offered', () => {
  const all = [past, current, upcoming];

  it('lists the running and upcoming cycles, not the over ones', () => {
    expect(liveCycles(all, TODAY)).toEqual([current, upcoming]);
    expect(offeredCycles(all, true, TODAY)).toEqual([current, upcoming]);
  });

  it('offers nothing while the team has cycles off', () => {
    expect(offeredCycles(all, false, TODAY)).toEqual([]);
  });
});

describe('the cycles page (#427)', () => {
  const older = cycle(0, '2026-11-16', '2026-11-29');
  const later = cycle(4, '2027-01-11', '2027-01-24');

  it('finds the running cycle, and none on a day between two cycles', () => {
    expect(currentCycleOf([past, current, upcoming], TODAY)).toBe(current);
    expect(currentCycleOf([past, current, upcoming], '2026-12-27')).toBe(current);
    // Open point 1: a change of start day can leave days that belong to no cycle.
    const gapped = [past, cycle(2, '2026-12-14', '2026-12-20'), cycle(3, '2026-12-23', '2027-01-05')];
    expect(currentCycleOf(gapped, '2026-12-21')).toBeUndefined();
    expect(currentCycleOf([], TODAY)).toBeUndefined();
  });

  it('groups the cycles: the running one, the upcoming soonest first and the past newest first', () => {
    const groups = groupCycles([older, past, current, upcoming, later], TODAY);
    expect(groups.current).toEqual([current]);
    expect(groups.upcoming).toEqual([upcoming, later]);
    expect(groups.past).toEqual([past, older]);
  });

  it('has empty groups for no cycles', () => {
    expect(groupCycles([], TODAY)).toEqual({ current: [], upcoming: [], past: [] });
  });
});
