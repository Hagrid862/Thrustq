import type { SyncRow } from '@thrustq/shared';
import { describe, expect, it, vi } from 'vitest';
import { id, rows } from '../local-db/testing';
import {
  cycleChangeText,
  cycleFailureText,
  cycleOptionLabel,
  cycleRange,
  cycleStage,
  liveCycles,
  offeredCycles,
  renameCycle,
  setCycleSettings,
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

describe('sending the settings', () => {
  const engine = (settled: unknown) => ({ mutate: vi.fn(async () => ({ mutationId: 'm', settled })) });

  it('sends the key of the team with the changed settings only', async () => {
    const e = engine(Promise.resolve({ status: 'applied', result: {} }));
    expect(await setCycleSettings(e as never, id('b1'), { cycles_enabled: true })).toEqual({ kind: 'applied' });
    expect(e.mutate).toHaveBeenCalledWith('team.set_cycle_settings', { team_id: id('b1'), cycles_enabled: true });
  });

  it('maps a refusal for a member to not-owner and anything else to failed', async () => {
    const refused = (code: string) => engine(Promise.resolve({ status: 'rejected', code, message: code }));
    expect(await setCycleSettings(refused('forbidden') as never, id('b1'), {})).toEqual({ kind: 'not-owner' });
    expect(await renameCycle(refused('not_found') as never, id('e1'), 'x')).toEqual({ kind: 'failed' });
    expect(await renameCycle({ mutate: vi.fn().mockRejectedValue(new Error('x')) } as never, id('e1'), null)).toEqual({
      kind: 'failed',
    });
  });

  it('sends null to take a name off', async () => {
    const e = engine(Promise.resolve({ status: 'applied', result: {} }));
    await renameCycle(e as never, id('e1'), null);
    expect(e.mutate).toHaveBeenCalledWith('cycle.rename', { cycle_id: id('e1'), name: null });
  });

  it('says nothing for an applied change or one another tab sent', () => {
    expect(cycleFailureText({ kind: 'applied' }, 'settings')).toBeNull();
    expect(cycleFailureText({ kind: 'elsewhere' }, 'name')).toBeNull();
    expect(cycleFailureText({ kind: 'failed' }, 'name')).toBe('Couldn’t rename the cycle. Try again.');
    expect(cycleFailureText({ kind: 'not-owner' }, 'settings')).toBe('Only owners can change cycles.');
  });
});
