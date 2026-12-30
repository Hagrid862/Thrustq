// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { id, TEAM } from '../lib/local-db/testing';
import { cyclePagesRows, cyclePagesStore, NOW } from '../lib/store/cycle-pages-fixture';
import { ANA, BEN, CAL, OTHER_TEAM } from '../lib/store/sidebar-fixture';
import type { Store } from '../lib/store/store';
import type { SyncStatus } from '../lib/sync/status';
import { setViewportWidth } from '../lib/testing/viewport';
import { CyclesView } from './cycles-view';
import { fakeEngine, ListProviders, pulled } from './list-view-testing';

// #427: a team's cycles, from the same fixture as the cycle page: Cycle 1 over (1/1), Cycle 2 running (Ben 1/4, Ana 2/5),
// Cycle 3 upcoming with nothing in it. Cycle 1 is the only finished one, so the velocity is what it completed: 1.

vi.mock('next/navigation', async () => (await import('../lib/testing/search-params')).navigationMock());

function open({
  store = cyclePagesStore(),
  userId = BEN,
  teamId = TEAM,
  status = pulled,
}: {
  store?: Store;
  userId?: string;
  teamId?: string;
  status?: SyncStatus;
} = {}) {
  render(
    <ListProviders store={store} userId={userId} engine={fakeEngine(status)}>
      <CyclesView workspace="acme" teamId={teamId} />
    </ListProviders>,
  );
}

const section = (name: string) => screen.getByRole('region', { name });
const links = (name: string) => within(section(name)).getAllByRole('link');

beforeEach(() => {
  setViewportWidth(1440);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('CyclesView', () => {
  it('is titled "Web / Cycles", the team linking to its list', () => {
    open();
    const title = screen.getByRole('heading', { level: 1 });
    expect(title.textContent).toBe('Web/Cycles');
    expect(within(title).getByRole('link', { name: 'Web' }).getAttribute('href')).toBe(`/acme/team/${TEAM}`);
  });

  it('lists the running, the upcoming and the past cycles in their own sections, each a link to its page', () => {
    open();
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toEqual([
      'Current',
      'Upcoming',
      'Past',
    ]);
    expect(links('Current')[0]?.getAttribute('href')).toBe(`/acme/team/${TEAM}/cycle/2`);
    expect(links('Upcoming')[0]?.getAttribute('href')).toBe(`/acme/team/${TEAM}/cycle/3`);
    expect(links('Past')[0]?.getAttribute('href')).toBe(`/acme/team/${TEAM}/cycle/1`);
  });

  it('gives each cycle its dates and the progress, done out of total, in its accessible name', () => {
    open();
    // The "1/4" is for the eye; a screen reader gets the sentence (the name has no "1/4" in it).
    const current = links('Current')[0] as HTMLElement;
    expect(current.getAttribute('aria-label')).toBeNull();
    expect(screen.getByRole('link', { name: 'Cycle 2, Dec 14 – Dec 27, 1 of 4 issues done, 400% of capacity' })).toBe(
      current,
    );
    // The name is one string; the drawn spans are hidden, or a browser puts a space before each comma (#506).
    expect(within(current).getByText('Cycle 2, Dec 14 – Dec 27, 1 of 4 issues done, 400% of capacity')).toBeTruthy();
    for (const drawn of ['Cycle 2', 'Dec 14 – Dec 27', '400% of capacity', '1/4']) {
      expect(within(current).getByText(drawn).getAttribute('aria-hidden')).toBe('true');
    }
    expect(screen.getByRole('link', { name: 'Cycle 1, Nov 30 – Dec 13, 1 of 1 issue done' })).toBeTruthy();
    // A cycle with nothing to do has dates and no progress.
    expect(screen.getByRole('link', { name: 'Cycle 3, Dec 28 – Jan 10, 2027' })).toBeTruthy();
  });

  it('counts only what the person can see: the owner’s Cycle 2 is 2 of 5, the member’s 1 of 4', () => {
    open({ userId: ANA });
    expect(
      screen.getByRole('link', { name: 'Cycle 2, Dec 14 – Dec 27, 2 of 5 issues done, 500% of capacity' }),
    ).toBeTruthy();
  });

  it('says the velocity once a cycle has finished, and nothing about capacity before', () => {
    open();
    const tile = section('Velocity');
    expect(tile.textContent).toContain('1issue per cycle');
    expect(within(tile).getByText('From the last cycle')).toBeTruthy();
    expect(within(tile).getByText('Cycle 1: 1 completed')).toBeTruthy();
    cleanup();
    open({ store: cyclePagesStore({ cycle: cyclePagesRows.cycle.filter((row) => row.number !== 1) }) });
    expect(screen.queryByText(/Velocity/)).toBeNull();
    expect(screen.queryByText(/of capacity/)).toBeNull();
  });

  it('starts with how far the current cycle is and how long it has', () => {
    open();
    const tile = section('Current cycle');
    expect(within(tile).getByText('1 of 4 done')).toBeTruthy();
    expect(within(tile).getByRole('progressbar').getAttribute('aria-valuenow')).toBe('25');
    expect(within(tile).getByText(/days left$/)).toBeTruthy();
    expect(within(tile).getByText('Takes 400% of capacity')).toBeTruthy();
  });

  it('has no tile for a current cycle when none is running', () => {
    open({ store: cyclePagesStore({ cycle: cyclePagesRows.cycle.filter((row) => row.number !== 2) }) });
    expect(screen.queryByRole('region', { name: 'Current cycle' })).toBeNull();
    expect(section('Velocity')).toBeTruthy();
  });

  it('shows a cycle’s name, and its number after it', () => {
    const cycle = cyclePagesRows.cycle.map((row) => (row.number === 2 ? { ...row, name: 'Launch sprint' } : row));
    open({ store: cyclePagesStore({ cycle }) });
    expect(
      screen.getByRole('link', {
        name: 'Launch sprint, Cycle 2, Dec 14 – Dec 27, 1 of 4 issues done, 400% of capacity',
      }),
    ).toBeTruthy();
  });

  it('lists the cycles that remain after cycles are turned off (P3)', () => {
    const team = cyclePagesRows.team.map((row) => (row.id === TEAM ? { ...row, cycles_enabled: false } : row));
    open({ store: cyclePagesStore({ team }) });
    expect(links('Current')).toHaveLength(1);
    expect(links('Past')).toHaveLength(1);
  });

  it('says so for a team with no cycles', () => {
    open({ store: cyclePagesStore({ cycle: [] }) });
    expect(within(screen.getByRole('main')).getByText(/This team has no cycles/)).toBeTruthy();
  });

  describe('a team the person can’t open', () => {
    it('is Not found for a team they are not in and for one that does not exist', () => {
      open({ userId: CAL });
      expect(screen.getByText('Not found')).toBeTruthy();
      cleanup();
      open({ teamId: OTHER_TEAM });
      expect(screen.getByText('Not found')).toBeTruthy();
      cleanup();
      open({ teamId: id('ff') });
      expect(screen.getByText('Not found')).toBeTruthy();
    });

    it('waits, instead of saying Not found, until the copy has had its first pull', () => {
      open({ userId: CAL, status: { ...pulled, hasCopy: false } });
      expect(screen.queryByText('Not found')).toBeNull();
      expect(screen.getByRole('main').querySelector('[aria-busy]')).not.toBeNull();
    });
  });
});
