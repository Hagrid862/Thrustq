/**
 * Cycles for the cycle UI tests (#426), on top of the issue fixture: Web (the team of WEB-42) has cycles on, with one
 * over, one running and two upcoming cycles when "today" is `TODAY`. Tests set the clock with `vi.setSystemTime`.
 * The Apps team has cycles off and one cycle of its own. Imported only by tests.
 */
import type { SyncRow } from '@thrustq/shared';
import { id, rows } from '../local-db/testing';
import { issueRows } from './issue-fixture';
import { OTHER_TEAM, TEAM } from './sidebar-fixture';
import { Store } from './store';

export const TODAY = '2026-12-14';
/** The instant tests pin the clock to: noon UTC on `TODAY`. */
export const NOW = '2026-12-14T12:00:00.000Z';

export const PAST_CYCLE = id('ca');
export const CURRENT_CYCLE = id('cb');
export const NEXT_CYCLE = id('cc');
export const LATER_CYCLE = id('cd');
export const APPS_CYCLE = id('ce');

const cycle = (cycleId: string, number: number, startsOn: string, endsOn: string, teamId = TEAM): SyncRow<'cycle'> => ({
  ...rows.cycle(cycleId, number, teamId),
  starts_on: startsOn,
  ends_on: endsOn,
});

export const cycleRows = {
  ...issueRows,
  team: issueRows.team.map((team) => (team.id === TEAM ? { ...team, cycles_enabled: true } : team)),
  cycle: [
    cycle(PAST_CYCLE, 1, '2026-11-30', '2026-12-13'),
    cycle(CURRENT_CYCLE, 2, '2026-12-14', '2026-12-27'),
    cycle(NEXT_CYCLE, 3, '2026-12-28', '2027-01-10'),
    cycle(LATER_CYCLE, 4, '2027-01-11', '2027-01-24'),
    cycle(APPS_CYCLE, 1, '2026-12-14', '2026-12-27', OTHER_TEAM),
  ],
};

/** The issue fixture's store with the cycles above; `issue` fields can be replaced (WEB-42 is `issue[0]`). */
export function cycleStore(issue: Partial<SyncRow<'issue'>> = {}, overrides: Partial<typeof cycleRows> = {}): Store {
  const [first, ...rest] = cycleRows.issue;
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ ...cycleRows, issue: [{ ...first, ...issue } as SyncRow<'issue'>, ...rest], ...overrides });
    tx.setStatus('ready');
  });
  return store;
}
