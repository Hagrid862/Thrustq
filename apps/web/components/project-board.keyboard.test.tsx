// @vitest-environment jsdom
/**
 * The project board on the real sync engine, by keyboard (#191, F8, F9, accessibility.md "Board"): the arrows and
 * `Enter`, the four pickers and `I` on the selected card, the keyboard drag (`Space`, `←` `→`, `Space`, `Esc`), the
 * selection through a pull that reorders and moves cards and through a column far longer than the slice that is drawn,
 * and a refused change rolled back with a toast naming the issue.
 */
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { IssuePriority, SyncRow } from '@thrustq/shared';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { filtersFromFields, type IssueFilters } from '../lib/filters/model';
import { openLocalDatabase } from '../lib/local-db';
import { ANA, id, rows, useFreshIndexedDb, WEB, WORKSPACE } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { BUG, issueRows } from '../lib/store/issue-fixture';
import { Store } from '../lib/store/store';
import { SyncEngine } from '../lib/sync/engine';
import { processLock } from '../lib/sync/lock';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { showRollbackNotices } from '../lib/sync/rollbacks';
import { fakeServer } from '../lib/sync/testing';
import { findPicker } from '../lib/testing/overlay';
import { setViewportWidth } from '../lib/testing/viewport';
import { clearToasts, getToasts } from '../lib/toast';
import { clearSelectionMemory } from '../lib/use-selection';
import { loadIssueBoard } from './lazy-issue-board';
import { ProjectBoard } from './project-board';

const navigate = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useParams: () => ({ workspace: 'acme' }), useRouter: () => navigate }));
vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => ({ open: vi.fn() }) }));

const issueId = (n: number) => id(`2${n.toString(16).padStart(5, '0')}`);

function issue(n: number, overrides: Partial<SyncRow<'issue'>> = {}): SyncRow<'issue'> {
  return {
    ...rows.issue(issueId(n), WEB, n),
    title: `Task ${n}`,
    status: 'todo',
    priority: 'none',
    assignee_id: null,
    // Newest first inside a group, so the list reads Task 1, Task 2, ... top down.
    created_at: new Date(Date.UTC(2026, 11, 1) - n * 3_600_000).toISOString(),
    ...overrides,
  };
}

let engines: SyncEngine[] = [];

async function open(
  issues: SyncRow<'issue'>[],
  {
    connected = true,
    filters,
    cycles = [],
  }: { connected?: boolean; filters?: IssueFilters; cycles?: SyncRow<'cycle'>[] } = {},
) {
  const { db } = await openLocalDatabase(ANA, WORKSPACE);
  const store = new Store();
  const server = fakeServer();
  const engine = new SyncEngine({
    db,
    store,
    userId: ANA,
    workspaceId: WORKSPACE,
    send: (request, signal) => server.send(request, signal),
    sendPull: async () => {
      throw new Error('No pull in these tests');
    },
    onRollback: showRollbackNotices,
    lock: processLock,
    pushDelay: 0,
    environment: {
      isVisible: () => true,
      onWake: () => () => {},
      isOnline: () => true,
      onConnectionChange: () => () => {},
      watchServer: () => () => {},
    },
  });
  await engine.load();
  store.batch((tx) => {
    tx.replaceConfirmed({
      ...issueRows,
      issue: issues,
      cycle: cycles,
      issue_label: [{ ...rows.issueLabel(id('f1'), issueId(1)), label_id: BUG }],
    });
    tx.setStatus('ready');
  });
  engines.push(engine);
  const user = userEvent.setup();
  const tree = (
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={connected ? engine : null}>
          <ProjectBoard projectId={WEB} workspace="acme" filters={filters} />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>
  );
  const view = render(tree);
  return { store, user, server, engine, view, tree };
}

const cardOf = (n: number) => screen.getByRole('listitem', { name: new RegExp(`^WEB-${n}: `) });
const column = (name: string) => screen.getByRole('group', { name: new RegExp(`^${name}\\b`) });
const selectedCard = () => document.querySelector<HTMLElement>('[data-selected]');
const selectedTitle = () => selectedCard()?.querySelector('a')?.textContent ?? null;
const focusedTitle = () =>
  document.activeElement?.closest('[data-selection-item]')?.querySelector('a')?.textContent ?? null;
const titlesIn = (name: string) =>
  within(column(name))
    .queryAllByRole('listitem')
    .map((card) => card.querySelector('a')?.textContent);
const drawn = () => document.querySelectorAll('[data-issue-id]').length;
const said = () => document.querySelector('[data-keyboard-drag-status]')?.textContent;

/**
 * jsdom has no layout and no stylesheet, so no column counts as a scroller and the window is the viewport: a column's
 * top is where the scroll offset puts it.
 */
function scrollColumn(name: string, offset: number) {
  const list = within(column(name)).getByRole('list');
  list.getBoundingClientRect = () => ({ top: -offset }) as DOMRect;
  act(() => {
    window.dispatchEvent(new Event('scroll'));
  });
}

function reset() {
  // biome-ignore lint/correctness/useHookAtTopLevel: a test helper named like a hook, not a React hook.
  useFreshIndexedDb();
  window.localStorage.clear();
  setViewportWidth(1440);
  navigate.push.mockReset();
}
function teardown() {
  for (const engine of engines) engine.close();
  engines = [];
  clearSelectionMemory();
  cleanup();
  clearToasts();
}

// The board is loaded on demand; these tests are about the board once it is there (lazy-issue-board.test.tsx).
beforeAll(() => loadIssueBoard());

describe('the board by keyboard', () => {
  beforeEach(reset);
  afterEach(teardown);

  it('moves the selection over the cards with the arrows and J / K, and the selected card holds focus', async () => {
    const { user } = await open([issue(1), issue(2), issue(3, { status: 'in_progress' })]);
    expect(selectedCard()).toBeNull();
    await user.keyboard('{ArrowDown}');
    expect([selectedTitle(), focusedTitle()]).toEqual(['Task 1', 'Task 1']);
    await user.keyboard('j');
    expect(selectedTitle()).toBe('Task 2');
    await user.keyboard('{ArrowDown}');
    expect(selectedTitle()).toBe('Task 2');
    await user.keyboard('k{ArrowUp}k');
    expect(selectedTitle()).toBe('Task 1');
    expect(cardOf(1).getAttribute('aria-current')).toBe('true');
    expect(cardOf(2).getAttribute('aria-current')).toBeNull();
  });

  it('moves between columns with ← and →, over empty ones, keeping the row', async () => {
    const { user } = await open([
      issue(1, { status: 'backlog' }),
      issue(2),
      issue(3),
      issue(4, { status: 'done' }),
      issue(5, { status: 'done' }),
    ]);
    await user.keyboard('{ArrowDown}{ArrowRight}');
    expect(selectedTitle()).toBe('Task 2');
    await user.keyboard('{ArrowDown}{ArrowRight}');
    // In Progress and In Review are empty: Done's second card is at the same row.
    expect(selectedTitle()).toBe('Task 5');
    await user.keyboard('{ArrowRight}');
    expect(selectedTitle()).toBe('Task 5');
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(selectedTitle()).toBe('Task 1');
    await user.keyboard('{ArrowLeft}');
    expect(selectedTitle()).toBe('Task 1');
  });

  it('is one tab stop: the selected card, with its link out of the tab order, and each card is named like a row', async () => {
    const { user } = await open([issue(1, { priority: 'high' }), issue(2, { status: 'done', assignee_id: ANA })]);
    await user.keyboard('{ArrowDown}');
    const stops = [...document.querySelectorAll<HTMLElement>('[data-issue-id], [data-selection-item]')].filter(
      (element) => element.tabIndex === 0,
    );
    expect(stops).toEqual([cardOf(1)]);
    expect(within(cardOf(1)).getByRole('link').tabIndex).toBe(-1);
    expect(cardOf(1).getAttribute('aria-label')).toBe('WEB-1: Task 1, Todo, High, unassigned');
    expect(cardOf(2).getAttribute('aria-label')).toBe('WEB-2: Task 2, Done, No priority, assigned to Ana');
    expect(cardOf(1).getAttribute('aria-roledescription')).toBe('draggable issue');
  });

  it('opens the selected issue with Enter, by its link', async () => {
    const { user } = await open([issue(1), issue(2)]);
    await user.keyboard('{ArrowDown}');
    const link = within(cardOf(1)).getByRole('link');
    const clicked = vi.fn((event: Event) => event.preventDefault());
    link.addEventListener('click', clicked);
    await user.keyboard('{Enter}');
    expect(clicked).toHaveBeenCalledTimes(1);
    expect(link.getAttribute('href')).toContain('WEB-1');
  });

  it('opens S, P and A on the selected card, applies at once and puts focus back on the card', async () => {
    const { user, store } = await open([issue(1), issue(2)]);
    await user.keyboard('{ArrowDown}');
    const cases: [string, RegExp, string, () => unknown, unknown][] = [
      ['p', /change priority/i, 'Urgent', () => store.row('issue', issueId(1))?.priority, 'urgent'],
      ['a', /assign to/i, 'Ana', () => store.row('issue', issueId(1))?.assignee_id, ANA],
    ];
    for (const [key, listbox, option, read, expected] of cases) {
      await user.keyboard(key);
      await screen.findByRole('listbox', { name: listbox });
      await user.click(await screen.findByRole('option', { name: new RegExp(option) }));
      await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
      expect(read()).toBe(expected);
      await waitFor(() => expect(document.activeElement).toBe(selectedCard()));
      expect(selectedTitle()).toBe('Task 1');
    }
  });

  it('picks with the keyboard alone, on the selected card only', async () => {
    const { user, store } = await open([issue(1), issue(2)]);
    await user.keyboard('{ArrowDown}jp');
    await findPicker(/change priority/i);
    await user.keyboard('urg{Enter}');
    expect(store.row('issue', issueId(2))?.priority).toBe<IssuePriority>('urgent');
    expect(store.row('issue', issueId(1))?.priority).toBe<IssuePriority>('none');
  });

  it('toggles labels with Enter, which stays open, and closes with Esc back on the card', async () => {
    const { user } = await open([issue(1), issue(2)]);
    await user.keyboard('{ArrowDown}l');
    const list = await findPicker(/labels/i);
    await user.keyboard('feat{Enter}');
    expect(
      within(list)
        .getAllByRole('option', { selected: true })
        .map((option) => option.textContent),
    ).toEqual(expect.arrayContaining(['Bug', 'Feature']));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(selectedCard()));
  });

  it('moves the card to its new column with S, keeps it selected and keeps focus on it', async () => {
    const { user } = await open([issue(1), issue(2)]);
    await user.keyboard('{ArrowDown}s');
    await screen.findByRole('listbox', { name: /change status/i });
    await user.click(await screen.findByRole('option', { name: /In Review/ }));
    await waitFor(() => expect(titlesIn('In Review 1 issue')).toEqual(['Task 1']));
    expect(titlesIn('Todo 1 issue')).toEqual(['Task 2']);
    expect(selectedTitle()).toBe('Task 1');
    await waitFor(() => expect(focusedTitle()).toBe('Task 1'));
    // The arrows go on from there.
    await user.keyboard('{ArrowLeft}');
    expect(selectedTitle()).toBe('Task 2');
  });

  it('assigns to you with I, and declines the key when it is already you', async () => {
    const { user, server } = await open([issue(1), issue(2, { assignee_id: ANA })]);
    await user.keyboard('i');
    expect(selectedCard()).toBeNull();
    await user.keyboard('{ArrowDown}i');
    expect(cardOf(1).getAttribute('aria-label')).toMatch(/assigned to Ana$/);
    await user.keyboard('i');
    await expect.poll(() => server.runs.size).toBe(1);
  });

  it('declines the keys while a picker is open and while the person cannot change anything', async () => {
    const { user } = await open([issue(1), issue(2)]);
    await user.keyboard('{ArrowDown}s');
    await findPicker(/change status/i);
    await user.keyboard('jk');
    expect(selectedTitle()).toBe('Task 1');
    await user.keyboard('{Escape}');
    cleanup();
    teardown();
    const offline = await open([issue(1)], { connected: false });
    await offline.user.keyboard('{ArrowDown}splai {Escape}');
    expect(selectedTitle()).toBe('Task 1');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(selectedCard()?.getAttribute('aria-label')).toMatch(/unassigned$/);
    expect(said()).toBe('');
  });

  it('keeps the selection on its issue when a pull reorders and moves cards, and keeps focus on it', async () => {
    const { user, store } = await open([
      issue(1, { priority: 'urgent' }),
      issue(2, { priority: 'high' }),
      issue(3, { priority: 'medium' }),
    ]);
    await user.keyboard('{ArrowDown}j');
    expect(selectedTitle()).toBe('Task 2');
    await act(async () => {
      store.batch((tx) => {
        tx.replaceConfirmed({
          ...issueRows,
          issue: [
            issue(1, { priority: 'low' }),
            issue(2, { priority: 'low', status: 'in_review', created_at: '2030-01-01T00:00:00.000Z' }),
            issue(3, { priority: 'urgent' }),
          ],
          issue_label: [],
        });
      });
    });
    expect(titlesIn('In Review 1 issue')).toEqual(['Task 2']);
    expect(selectedTitle()).toBe('Task 2');
    expect(focusedTitle()).toBe('Task 2');
    await user.keyboard('{ArrowLeft}');
    expect(selectedTitle()).toBe('Task 3');
  });

  it('hands the selection to the card that took its place when its issue leaves the board', async () => {
    const { user, store } = await open([issue(1), issue(2), issue(3)]);
    await user.keyboard('{ArrowDown}j');
    expect(selectedTitle()).toBe('Task 2');
    await act(async () => {
      store.batch((tx) => {
        tx.replaceConfirmed({ ...issueRows, issue: [issue(1), issue(3)], issue_label: [] });
      });
    });
    await waitFor(() => expect(selectedTitle()).toBe('Task 3'));
    await waitFor(() => expect(focusedTitle()).toBe('Task 3'));
  });

  it('rolls a refused change back with a toast that names the issue, and the card is back in its column', async () => {
    const { user, server } = await open([issue(1), issue(2)]);
    await user.keyboard('{ArrowDown}');
    // The server refuses every mutation from now on.
    const send = server.send;
    server.send = async (request, signal) => {
      for (const { mutation_id } of request.mutations) server.reject.add(mutation_id);
      return send(request, signal);
    };
    await user.keyboard('s');
    await screen.findByRole('listbox', { name: /change status/i });
    await user.click(await screen.findByRole('option', { name: /In Progress/ }));
    await waitFor(() => expect(titlesIn('In Progress 1 issue')).toEqual(['Task 1']));
    await waitFor(() => expect(titlesIn('Todo 2 issues')).toEqual(['Task 1', 'Task 2']));
    const toasts = getToasts().filter((toast) => toast.kind === 'rollback');
    expect(toasts.map((toast) => toast.text)).toEqual(['Couldn’t save WEB-1: you no longer have access.']);
    // The card has no highlight beyond its selection, and it is still the selected one.
    expect(selectedTitle()).toBe('Task 1');
    await waitFor(() => expect(focusedTitle()).toBe('Task 1'));
  });
});

describe('the keyboard drag', () => {
  beforeEach(reset);
  afterEach(teardown);

  it('picks the selected card up with Space, chooses a status with the arrows and drops it with Space', async () => {
    const { user, server } = await open([issue(1), issue(2), issue(3, { status: 'in_progress' })]);
    await user.keyboard('{ArrowDown}');
    await user.keyboard(' ');
    expect(said()).toMatch(/^Picked up WEB-1\./);
    expect(selectedCard()?.querySelector('[data-issue-id]')?.className).toMatch(/shadow-soft-5/);
    await user.keyboard('{ArrowRight}');
    expect(said()).toBe('Over In Progress.');
    // The drop target is the column's tint and the insertion line, as with the pointer; nothing is saved yet.
    expect(column('In Progress').getAttribute('data-drop-target')).toBe('true');
    expect(column('In Progress').querySelector('[data-insertion-line]')).not.toBeNull();
    expect(column('Todo 2 issues').getAttribute('data-drop-target')).toBeNull();
    expect(server.runs.size).toBe(0);
    await user.keyboard('{ArrowRight}{ArrowLeft}{ArrowRight}');
    expect(said()).toBe('Over In Review.');
    await user.keyboard(' ');
    expect(said()).toBe('Moved WEB-1 to In Review.');
    await waitFor(() => expect(titlesIn('In Review 1 issue')).toEqual(['Task 1']));
    expect(titlesIn('Todo 1 issue')).toEqual(['Task 2']);
    await expect.poll(() => server.runs.size).toBe(1);
    expect(selectedTitle()).toBe('Task 1');
    await waitFor(() => expect(focusedTitle()).toBe('Task 1'));
    expect(column('In Review 1 issue').getAttribute('data-drop-target')).toBeNull();
  });

  it('says a dropped card is hidden by the filter when its new status is one the filter leaves out', async () => {
    const { user, server } = await open([issue(1), issue(2), issue(3, { status: 'in_progress' })], {
      filters: filtersFromFields({ status: ['todo', 'in_progress'] }),
    });
    await user.keyboard('{ArrowDown} ');
    await user.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}');
    expect(said()).toBe('Over Done.');
    await user.keyboard(' ');
    expect(said()).toBe('WEB-1 moved to Done, hidden by the filter.');
    await expect.poll(() => server.runs.size).toBe(1);
    // The card left the board with its move: nothing in any column is Task 1.
    await waitFor(() => expect(document.body.textContent).not.toContain('Task 1'));
  });

  it('judges a dropped card by the cycle filter with the dates of its cycle, so a card that stays is not called hidden', async () => {
    const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    const running = { ...rows.cycle(id('cb'), 1), starts_on: day(-1), ends_on: day(6) };
    const { user } = await open([issue(1, { cycle_id: running.id }), issue(2, { cycle_id: running.id })], {
      filters: filtersFromFields({ cycle: ['current'] }),
      cycles: [running],
    });
    await user.keyboard('{ArrowDown} ');
    await user.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}');
    expect(said()).toBe('Over Done.');
    await user.keyboard(' ');
    expect(said()).toBe('Moved WEB-1 to Done.');
    await waitFor(() => expect(titlesIn('Done 1 issue')).toEqual(['Task 1']));
  });

  it('keeps the plain announcement when the filter still shows the card where it lands', async () => {
    const { user } = await open([issue(1), issue(2)], {
      filters: filtersFromFields({ status: ['todo', 'in_progress'] }),
    });
    await user.keyboard('{ArrowDown} {ArrowRight} ');
    expect(said()).toBe('Moved WEB-1 to In Progress.');
    await waitFor(() => expect(titlesIn('In Progress 1 issue')).toEqual(['Task 1']));
  });

  it('can reach every status from every other, so every drag has a keyboard equivalent', async () => {
    const statuses = ['Backlog', 'Todo', 'In Progress', 'In Review', 'Done', 'Canceled'];
    const { user, store } = await open([issue(1, { status: 'backlog' })]);
    await user.keyboard('{ArrowDown}');
    let at = 0;
    for (const to of [5, 0, 3, 4, 1, 2, 2, 0]) {
      await user.keyboard(' ');
      if (to !== at) await user.keyboard((to > at ? '{ArrowRight}' : '{ArrowLeft}').repeat(Math.abs(to - at)));
      await user.keyboard(' ');
      at = to;
      await waitFor(() =>
        expect(store.row('issue', issueId(1))?.status).toBe(statuses[to]?.toLowerCase().replace(' ', '_')),
      );
    }
  });

  it('cancels with Esc, saves nothing and says where the card stays', async () => {
    const { user, server } = await open([issue(1), issue(2)]);
    await user.keyboard('{ArrowDown} {ArrowRight}{ArrowRight}');
    await user.keyboard('{Escape}');
    expect(said()).toBe('Move canceled. WEB-1 stays in Todo.');
    expect(column('In Review').getAttribute('data-drop-target')).toBeNull();
    expect(titlesIn('Todo 2 issues')).toEqual(['Task 1', 'Task 2']);
    expect(server.runs.size).toBe(0);
    expect(navigate.push).not.toHaveBeenCalled();
    // Nothing is held any more: the arrows move the selection again.
    await user.keyboard('{ArrowDown}');
    expect(selectedTitle()).toBe('Task 2');
  });

  it('saves nothing when the card is dropped over its own status', async () => {
    const { user, server } = await open([issue(1)]);
    await user.keyboard('{ArrowDown} {ArrowRight}{ArrowLeft} ');
    expect(said()).toBe('WEB-1 stays in Todo.');
    expect(server.runs.size).toBe(0);
  });

  it('says there is no status further, and that up and down choose nothing', async () => {
    const { user } = await open([issue(1, { status: 'backlog' })]);
    await user.keyboard('{ArrowDown} {ArrowLeft}');
    expect(said()).toBe('Still over Backlog: there is no status further that way.');
    await user.keyboard('{ArrowDown}');
    expect(said()).toMatch(/^A card sits in its column by priority, then newest/);
    await user.keyboard('{ArrowUp}j');
    expect(selectedTitle()).toBe('Task 1');
    expect(column('Backlog 1 issue').getAttribute('data-drop-target')).toBeNull();
  });

  it('leaves S P A L I, Enter and the selection alone while a card is up', async () => {
    const { user, server } = await open([issue(1), issue(2)]);
    await user.keyboard('{ArrowDown} ');
    const link = within(cardOf(1)).getByRole('link');
    const clicked = vi.fn((event: Event) => event.preventDefault());
    link.addEventListener('click', clicked);
    await user.keyboard('splaij{Enter}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(clicked).not.toHaveBeenCalled();
    expect(selectedTitle()).toBe('Task 1');
    expect(server.runs.size).toBe(0);
  });

  it('does nothing when the person cannot change anything', async () => {
    const { user } = await open([issue(1)], { connected: false });
    await user.keyboard('{ArrowDown} {ArrowRight}');
    expect(said()).toBe('');
    expect(column('In Progress').getAttribute('data-drop-target')).toBeNull();
  });

  it('puts the card down when its issue leaves the board while it is up', async () => {
    const { user, store } = await open([issue(1), issue(2)]);
    await user.keyboard('{ArrowDown} {ArrowRight}');
    await act(async () => {
      store.batch((tx) => {
        tx.replaceConfirmed({ ...issueRows, issue: [issue(2)], issue_label: [] });
      });
    });
    await waitFor(() => expect(said()).toBe('WEB-1 is no longer on the board. Move canceled.'));
    expect(column('In Progress').getAttribute('data-drop-target')).toBeNull();
    // The arrows are the selection's again.
    await user.keyboard('{ArrowDown}');
    expect(selectedTitle()).toBe('Task 2');
  });

  it('rolls a refused drop back with a toast that names the issue', async () => {
    const { user, server } = await open([issue(1)]);
    const send = server.send;
    server.send = async (request, signal) => {
      for (const { mutation_id } of request.mutations) server.reject.add(mutation_id);
      return send(request, signal);
    };
    await user.keyboard('{ArrowDown} {ArrowRight} ');
    await waitFor(() => expect(titlesIn('Todo 1 issue')).toEqual(['Task 1']));
    await waitFor(() => expect(getToasts().filter((toast) => toast.kind === 'rollback')).toHaveLength(1));
    expect(getToasts()[0]?.text).toBe('Couldn’t save WEB-1: you no longer have access.');
    expect(selectedTitle()).toBe('Task 1');
  });
});

describe('a column longer than the slice that is drawn', () => {
  beforeEach(reset);
  afterEach(teardown);

  const many = Array.from({ length: 300 }, (_, index) => issue(index + 1));

  it('draws a slice, and ↑ from nothing reaches the last card of the first column and draws it', async () => {
    const { user } = await open(many);
    expect(drawn()).toBeLessThan(60);
    expect(screen.queryByRole('listitem', { name: /^WEB-300: / })).toBeNull();
    await user.keyboard('{ArrowUp}');
    expect(selectedTitle()).toBe('Task 300');
    expect(focusedTitle()).toBe('Task 300');
    expect(drawn()).toBeLessThan(61);
  });

  it('keeps the selected card drawn when its column scrolls away from it, and the arrows go on from it', async () => {
    const { user } = await open(many);
    await user.keyboard('{ArrowDown}jj');
    expect(selectedTitle()).toBe('Task 3');
    const node = cardOf(3);
    scrollColumn('Todo 300 issues', 6000);
    expect(screen.queryByRole('listitem', { name: /^WEB-55: / })).not.toBeNull();
    expect(screen.queryByRole('listitem', { name: /^WEB-4: / })).toBeNull();
    // Still there, still focused, and the same node: it was not drawn again.
    expect(cardOf(3)).toBe(node);
    expect(selectedTitle()).toBe('Task 3');
    expect(focusedTitle()).toBe('Task 3');
    expect(drawn()).toBeLessThan(62);
    await user.keyboard('j');
    expect(selectedTitle()).toBe('Task 4');
    await waitFor(() => expect(focusedTitle()).toBe('Task 4'));
  });

  it('opens a picker and lifts a selected card that is outside the slice', async () => {
    const { user, store } = await open(many);
    await user.keyboard('{ArrowUp}p');
    await findPicker(/change priority/i);
    await user.keyboard('low{Enter}');
    expect(store.row('issue', issueId(300))?.priority).toBe('low');
    await user.keyboard(' {ArrowRight} ');
    await waitFor(() => expect(store.row('issue', issueId(300))?.status).toBe('in_progress'));
    expect(selectedTitle()).toBe('Task 300');
  });
});

describe('the selection across pages', () => {
  beforeEach(reset);
  afterEach(teardown);

  it('returns with the selection and focus on it when the board mounts again (Esc from the issue)', async () => {
    const { user, view, tree } = await open([issue(1), issue(2), issue(3)]);
    await user.keyboard('{ArrowDown}j');
    expect(selectedTitle()).toBe('Task 2');
    view.unmount();
    render(tree);
    expect(selectedTitle()).toBe('Task 2');
    await waitFor(() => expect(focusedTitle()).toBe('Task 2'));
  });
});
