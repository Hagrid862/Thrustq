/**
 * The cycle pages' fixture (#427), on top of the list fixture (`list-fixture.ts`): team Web has cycles on, with one over,
 * one running and one upcoming cycle when "today" is `TODAY` (tests pin the clock with `vi.setSystemTime(NOW)`). Imported
 * only by tests.
 *
 * Cycle 2, the running one, holds six issues across the team's projects:
 * - in Triage: Fix the login (In Progress) and Plan the quarter (Done);
 * - in Website: Pick a font (Backlog);
 * - in the private Security, where Ben is a member: Rotate keys (Todo);
 * - in the archived Old: Wind it down (Canceled);
 * - in the private Ops, which Ben can't see: Restore the backup (Done).
 *
 * So Ben's progress is 1 of 4 (the Canceled one doesn't count and Ops isn't his to see), and Ana, an owner, sees 2 of 5.
 * Cycle 1, over, holds one Done issue; Cycle 3, upcoming, holds none.
 */
import type { SyncRow } from '@thrustq/shared';
import { id, rows, TEAM, WEB } from '../local-db/testing';
import { ANA_TASK, KEYS, LOGIN, LOOSE, listRows, OLD_TASK, OPS_TASK } from './list-fixture';
import { Store } from './store';
import type { TableRows } from './tables';

export const TODAY = '2026-12-14';
/** The instant tests pin the clock to: noon UTC on `TODAY`. */
export const NOW = '2026-12-14T12:00:00.000Z';

export const PAST = id('ca');
export const CURRENT = id('cb');
export const UPCOMING = id('cc');
export const OLDER_TASK = id('d21');

const cycle = (cycleId: string, number: number, startsOn: string, endsOn: string): SyncRow<'cycle'> => ({
  ...rows.cycle(cycleId, number, TEAM),
  starts_on: startsOn,
  ends_on: endsOn,
});

const inCycle: Record<string, { cycle_id: string; status?: SyncRow<'issue'>['status'] }> = {
  [LOGIN]: { cycle_id: CURRENT },
  [ANA_TASK]: { cycle_id: CURRENT, status: 'done' },
  [LOOSE]: { cycle_id: CURRENT },
  [KEYS]: { cycle_id: CURRENT },
  [OLD_TASK]: { cycle_id: CURRENT, status: 'canceled' },
  [OPS_TASK]: { cycle_id: CURRENT, status: 'done' },
};

export const cyclePagesRows = {
  ...listRows,
  team: listRows.team.map((team) => (team.id === TEAM ? { ...team, cycles_enabled: true } : team)),
  cycle: [
    cycle(PAST, 1, '2026-11-30', '2026-12-13'),
    cycle(CURRENT, 2, '2026-12-14', '2026-12-27'),
    cycle(UPCOMING, 3, '2026-12-28', '2027-01-10'),
  ],
  issue: [
    ...listRows.issue.map((issue) => ({ ...issue, ...inCycle[issue.id] })),
    {
      ...rows.issue(OLDER_TASK, WEB, 3),
      title: 'Last sprint’s work',
      status: 'done' as const,
      cycle_id: PAST,
    },
  ],
} satisfies TableRows;

export function cyclePagesStore(overrides: TableRows = {}): Store {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ ...cyclePagesRows, ...overrides });
    tx.setStatus('ready');
  });
  return store;
}
