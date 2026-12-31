// @vitest-environment jsdom
/**
 * The project issue list on the real sync engine, by keyboard (#109, F8, F9): `J` / `K` and `Enter`, the four pickers
 * and `I` on the selected row, the cells with the mouse, the selection through a pull that reorders rows and through
 * a list far longer than the slice that is drawn, and a refused change rolled back with a toast naming the issue.
 */
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { IssuePriority, SyncRow } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { ProjectIssueList } from './project-issue-list';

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

async function open(issues: SyncRow<'issue'>[], { connected = true }: { connected?: boolean } = {}) {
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
          <div data-testid="scroller" style={{ overflow: 'auto', height: 400 }}>
            <ProjectIssueList projectId={WEB} workspace="acme" />
          </div>
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>
  );
  const view = render(tree);
  return { store, user, server, engine, view, tree };
}

const rowOf = (n: number) => screen.getByRole('group', { name: new RegExp(`^WEB-${n}: `) });
const selectedRow = () => document.querySelector<HTMLElement>('[data-selected]');
const selectedTitle = () => selectedRow()?.querySelector('a')?.textContent ?? null;
const focusedTitle = () => document.activeElement?.closest('[data-issue-id]')?.querySelector('a')?.textContent ?? null;
const drawn = () => document.querySelectorAll('[data-issue-id]').length;

/** jsdom has no layout: the list's top is where the scroll offset puts it, the viewport 400 px high. */
function scrollTo(offset: number) {
  const scroller = screen.getByTestId('scroller');
  const list = scroller.firstElementChild as HTMLElement;
  Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 400 });
  list.getBoundingClientRect = () => ({ top: -offset }) as DOMRect;
  act(() => {
    scroller.dispatchEvent(new Event('scroll'));
  });
}

describe('the issue list by keyboard', () => {
  beforeEach(() => {
    useFreshIndexedDb();
    window.localStorage.clear();
    setViewportWidth(1440);
    navigate.push.mockReset();
  });
  afterEach(() => {
    for (const engine of engines) engine.close();
    engines = [];
    clearSelectionMemory();
    cleanup();
    clearToasts();
  });

  it('moves the selection with J and K and the arrows, and the selected row holds focus', async () => {
    const { user } = await open([issue(1), issue(2), issue(3)]);
    expect(selectedRow()).toBeNull();
    await user.keyboard('j');
    expect([selectedTitle(), focusedTitle()]).toEqual(['Task 1', 'Task 1']);
    await user.keyboard('j{ArrowDown}');
    expect(selectedTitle()).toBe('Task 3');
    await user.keyboard('j');
    expect(selectedTitle()).toBe('Task 3');
    await user.keyboard('k{ArrowUp}k');
    expect(selectedTitle()).toBe('Task 1');
    expect(rowOf(1).getAttribute('aria-current')).toBe('true');
    expect(rowOf(2).getAttribute('aria-current')).toBeNull();
  });

  it('is one tab stop: the selected row, with the cells and the link out of the tab order', async () => {
    const { user } = await open([issue(1), issue(2)]);
    await user.keyboard('j');
    const stops = [...document.querySelectorAll<HTMLElement>('button, a, [data-issue-id]')].filter(
      (element) => element.tabIndex === 0,
    );
    // The group headers' buttons keep their own stop; the rows contribute one.
    expect(stops.filter((element) => element.hasAttribute('data-issue-id'))).toEqual([rowOf(1)]);
    expect(within(rowOf(1)).getByRole('link').tabIndex).toBe(-1);
    expect(within(rowOf(1)).getByRole('button', { name: /^Status:/ }).tabIndex).toBe(-1);
  });

  it('skips the headers and the rows of a closed group', async () => {
    const { user } = await open([issue(1), issue(2, { status: 'done' }), issue(3, { status: 'in_progress' })]);
    await user.keyboard('jj');
    expect(selectedTitle()).toBe('Task 1');
    await user.keyboard('k');
    expect(selectedTitle()).toBe('Task 3');
  });

  it('opens the selected issue with Enter, by its link', async () => {
    const { user } = await open([issue(1), issue(2)]);
    await user.keyboard('j');
    const link = within(rowOf(1)).getByRole('link');
    const clicked = vi.fn((event: Event) => event.preventDefault());
    link.addEventListener('click', clicked);
    await user.keyboard('{Enter}');
    expect(clicked).toHaveBeenCalledTimes(1);
    expect(link.getAttribute('href')).toContain('WEB-1');
  });

  it('shows each property picked with its key at once and puts focus back on the row', async () => {
    const { user } = await open([issue(1), issue(2)]);
    await user.keyboard('j');
    const cases: [string, RegExp, string, string][] = [
      ['s', /change status/i, 'In Progress', 'Status: In Progress'],
      ['p', /change priority/i, 'Urgent', 'Priority: Urgent'],
      ['a', /assign to/i, 'Ana', 'Assignee: Ana'],
    ];
    for (const [key, listbox, option, name] of cases) {
      await user.keyboard(key);
      await screen.findByRole('listbox', { name: listbox });
      await user.click(await screen.findByRole('option', { name: new RegExp(option) }));
      await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
      expect(within(screen.getByRole('group', { name: /^WEB-1: / })).getByRole('button', { name })).toBeDefined();
      await waitFor(() => expect(document.activeElement).toBe(selectedRow()));
    }
  });

  it('opens the due date with ⇧D, and leaves ⇧E alone where the team does not estimate (#775)', async () => {
    const { user } = await open([issue(1), issue(2)]);
    await user.keyboard('j{Shift>}E{/Shift}');
    expect(screen.queryByRole('listbox')).toBeNull();
    await user.keyboard('{Shift>}D{/Shift}');
    expect(await screen.findByRole('listbox', { name: /due date/i })).toBeDefined();
  });

  it('picks with the keyboard alone, and acts on the selected row only', async () => {
    const { user, store } = await open([issue(1), issue(2)]);
    await user.keyboard('jjp');
    await findPicker(/change priority/i);
    await user.keyboard('urg{Enter}');
    expect(store.row('issue', issueId(2))?.priority).toBe<IssuePriority>('urgent');
    expect(store.row('issue', issueId(1))?.priority).toBe<IssuePriority>('none');
  });

  it('toggles labels with Enter, which stays open, and closes with Esc', async () => {
    const { user } = await open([issue(1), issue(2)]);
    await user.keyboard('jl');
    const list = await findPicker(/labels/i);
    await user.keyboard('feat{Enter}');
    expect(
      within(list)
        .getAllByRole('option', { selected: true })
        .map((option) => option.textContent),
    ).toEqual(expect.arrayContaining(['Bug', 'Feature']));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    await waitFor(() => expect(selectedRow()?.contains(document.activeElement)).toBe(true));
  });

  it('assigns to you with I, and declines the key when it is already you', async () => {
    const { user, server } = await open([issue(1), issue(2, { assignee_id: ANA })]);
    await user.keyboard('i');
    expect(selectedRow()).toBeNull();
    await user.keyboard('ji');
    expect(within(rowOf(1)).getByRole('button', { name: 'Assignee: Ana' })).toBeDefined();
    await user.keyboard('ji');
    await expect.poll(() => server.runs.size).toBe(1);
  });

  it('opens a picker from a cell with the mouse and selects its row', async () => {
    const { user } = await open([issue(1), issue(2)]);
    await user.click(within(rowOf(2)).getByRole('button', { name: /^Priority:/ }));
    await screen.findByRole('listbox', { name: /change priority/i });
    expect(selectedTitle()).toBe('Task 2');
    await user.click(await screen.findByRole('option', { name: /High/ }));
    expect(within(rowOf(2)).getByRole('button', { name: 'Priority: High' })).toBeDefined();
    // Another row's key works on the new selection, the cells of both rows are live.
    // High moves Task 2 above Task 1, so `J` goes to Task 1.
    await user.keyboard('{Escape}j');
    expect(selectedTitle()).toBe('Task 1');
  });

  it('leaves the keys alone while a field has focus or a picker is open', async () => {
    const { user } = await open([issue(1), issue(2)]);
    await user.keyboard('js');
    await findPicker(/change status/i);
    await user.keyboard('jk');
    expect(selectedTitle()).toBe('Task 1');
  });

  it('keeps the selection on its issue when a pull reorders the rows, and keeps focus on it', async () => {
    const { user, store } = await open([
      issue(1, { priority: 'urgent' }),
      issue(2, { priority: 'high' }),
      issue(3, { priority: 'medium' }),
    ]);
    await user.keyboard('jj');
    expect(selectedTitle()).toBe('Task 2');
    await act(async () => {
      store.batch((tx) => {
        tx.replaceConfirmed({
          ...issueRows,
          issue: [
            issue(1, { priority: 'low' }),
            issue(2, { priority: 'low', created_at: '2030-01-01T00:00:00.000Z' }),
            issue(3, { priority: 'urgent' }),
          ],
          issue_label: [],
        });
      });
    });
    expect([...document.querySelectorAll('[data-issue-id] a')].map((link) => link.textContent)).not.toEqual([
      'Task 1',
      'Task 2',
      'Task 3',
    ]);
    expect(selectedTitle()).toBe('Task 2');
    expect(focusedTitle()).toBe('Task 2');
    await user.keyboard('j');
    expect(selectedTitle()).not.toBe('Task 2');
  });

  it('hands the selection to the row that took its place when its issue leaves for a closed group', async () => {
    const { user } = await open([issue(1), issue(2), issue(3)]);
    await user.keyboard('jjs');
    await screen.findByRole('listbox', { name: /change status/i });
    await user.click(await screen.findByRole('option', { name: /Done/ }));
    await waitFor(() => expect(selectedTitle()).toBe('Task 3'));
    await waitFor(() => expect(focusedTitle()).toBe('Task 3'));
  });

  it('rolls a refused change back with a toast that names the issue', async () => {
    const { user, server } = await open([issue(1), issue(2)]);
    await user.keyboard('j');
    server.rejectWith.clear();
    // The server refuses every mutation from now on.
    const send = server.send;
    server.send = async (request, signal) => {
      for (const { mutation_id } of request.mutations) server.reject.add(mutation_id);
      return send(request, signal);
    };
    await user.keyboard('s');
    await screen.findByRole('listbox', { name: /change status/i });
    await user.click(await screen.findByRole('option', { name: /In Progress/ }));
    expect(within(rowOf(1)).getByRole('button', { name: 'Status: In Progress' })).toBeDefined();
    await waitFor(() => expect(within(rowOf(1)).getByRole('button', { name: 'Status: Todo' })).toBeDefined());
    const toasts = getToasts().filter((toast) => toast.kind === 'rollback');
    expect(toasts.map((toast) => toast.text)).toEqual(['Couldn’t save WEB-1: you no longer have access.']);
    // The row has no highlight beyond its selection.
    expect(selectedTitle()).toBe('Task 1');
  });

  it('declines S P A L and I when the person cannot change anything', async () => {
    const { user } = await open([issue(1)], { connected: false });
    await user.keyboard('jsplai');
    expect(selectedTitle()).toBe('Task 1');
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});

describe('on a phone', () => {
  beforeEach(() => {
    useFreshIndexedDb();
    window.localStorage.clear();
    setViewportWidth(400, 'coarse');
  });
  afterEach(() => {
    for (const engine of engines) engine.close();
    engines = [];
    clearSelectionMemory();
    cleanup();
    clearToasts();
  });

  it('leaves A and L alone, whose cells are hidden, and still opens S and P', async () => {
    const { user } = await open([issue(1)]);
    await user.keyboard('jal');
    expect(screen.queryByRole('listbox')).toBeNull();
    await user.keyboard('s');
    expect(await screen.findByRole('listbox', { name: /change status/i })).toBeDefined();
  });

  it.each([
    ['a', /assign/i],
    ['l', /label/i],
  ])('keeps %s in a narrow window with a mouse and a keyboard', async (key, name) => {
    setViewportWidth(400);
    const { user } = await open([issue(1)]);
    await user.keyboard(`j${key}`);
    expect(await screen.findByRole('listbox', { name })).toBeDefined();
  });
});

describe('a list longer than the slice that is drawn', () => {
  beforeEach(() => {
    useFreshIndexedDb();
    window.localStorage.clear();
    setViewportWidth(1440);
  });
  afterEach(() => {
    for (const engine of engines) engine.close();
    engines = [];
    clearSelectionMemory();
    cleanup();
    clearToasts();
  });

  const many = Array.from({ length: 300 }, (_, index) => issue(index + 1));

  it('draws a slice, and K from nothing reaches the last row and draws it with the rest unchanged', async () => {
    const { user } = await open(many);
    expect(drawn()).toBeLessThan(60);
    expect(screen.queryByRole('group', { name: /^WEB-300: / })).toBeNull();
    await user.keyboard('k');
    expect(selectedTitle()).toBe('Task 300');
    expect(focusedTitle()).toBe('Task 300');
    expect(drawn()).toBeLessThan(61);
  });

  it('keeps the selected row drawn when the person scrolls away from it, and J goes on from it', async () => {
    const { user } = await open(many);
    await user.keyboard('jjj');
    expect(selectedTitle()).toBe('Task 3');
    const node = rowOf(3);
    scrollTo(6000);
    expect(screen.queryByRole('group', { name: /^WEB-160: / })).not.toBeNull();
    expect(screen.queryByRole('group', { name: /^WEB-4: / })).toBeNull();
    // Still there, still focused, and the same node: it was not drawn again.
    expect(rowOf(3)).toBe(node);
    expect(selectedTitle()).toBe('Task 3');
    expect(focusedTitle()).toBe('Task 3');
    expect(drawn()).toBeLessThan(62);
    await user.keyboard('j');
    expect(selectedTitle()).toBe('Task 4');
    await waitFor(() => expect(focusedTitle()).toBe('Task 4'));
    expect(drawn()).toBeLessThan(62);
  });

  it('opens a picker on a selected row that is outside the slice', async () => {
    const { user } = await open(many);
    await user.keyboard('k');
    await user.keyboard('p');
    await findPicker(/change priority/i);
    await user.keyboard('low{Enter}');
    expect(
      within(screen.getByRole('group', { name: /^WEB-300: / })).getByRole('button', { name: 'Priority: Low' }),
    ).toBeDefined();
  });
});

describe('the selection across pages', () => {
  beforeEach(() => {
    useFreshIndexedDb();
    window.localStorage.clear();
    setViewportWidth(1440);
  });
  afterEach(() => {
    for (const engine of engines) engine.close();
    engines = [];
    clearSelectionMemory();
    cleanup();
    clearToasts();
  });

  it('returns with the selection and focus on it when the list mounts again (Esc from the issue)', async () => {
    const { user, view, tree } = await open([issue(1), issue(2), issue(3)]);
    await user.keyboard('jj');
    expect(selectedTitle()).toBe('Task 2');
    view.unmount();
    render(tree);
    expect(selectedTitle()).toBe('Task 2');
    await waitFor(() => expect(focusedTitle()).toBe('Task 2'));
  });

  it('returns with the groups the person opened, and the selection inside one (Esc from the issue)', async () => {
    const { user, view, tree } = await open([issue(1), issue(2, { status: 'done' }), issue(3, { status: 'done' })]);
    // Done starts collapsed: open it, go down into it and select its second row.
    await user.click(screen.getByRole('button', { name: /^Done/ }));
    await user.keyboard('jjj');
    expect(selectedTitle()).toBe('Task 3');
    view.unmount();
    render(tree);
    expect(screen.getByRole('button', { name: /^Done/ }).getAttribute('aria-expanded')).toBe('true');
    expect(selectedTitle()).toBe('Task 3');
    await waitFor(() => expect(focusedTitle()).toBe('Task 3'));
  });

  it('keeps a group the person closed closed when the list mounts again', async () => {
    const { user, view, tree } = await open([issue(1), issue(2, { status: 'done' })]);
    await user.click(screen.getByRole('button', { name: /^Todo/ }));
    view.unmount();
    render(tree);
    expect(screen.getByRole('button', { name: /^Todo/ }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByRole('button', { name: /^Done/ }).getAttribute('aria-expanded')).toBe('false');
  });

  it('starts a reloaded list from what the account saved (#449): Done stays open, Todo stays closed', async () => {
    const { user, view, tree } = await open([issue(1), issue(2, { status: 'done' })]);
    await user.click(screen.getByRole('button', { name: /^Done/ }));
    await user.click(screen.getByRole('button', { name: /^Todo/ }));
    view.unmount();
    clearSelectionMemory();
    render(tree);
    expect(screen.getByRole('button', { name: /^Done/ }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: /^Todo/ }).getAttribute('aria-expanded')).toBe('false');
  });

  const peek = () => screen.queryByRole('region', { name: /^Peek: / });

  it('Space shows the selected issue, the panel follows J, and Space or Esc closes it', async () => {
    const { user } = await open([issue(1, { description: 'Steps to **reproduce**.' }), issue(2)]);
    await user.keyboard(' ');
    expect(peek()).toBeNull();
    await user.keyboard('j ');
    const panel = screen.getByRole('region', { name: 'Peek: WEB-1' });
    expect(within(panel).getByRole('heading', { name: 'Task 1' })).toBeTruthy();
    // The Markdown renderer is loaded on demand.
    expect(await within(panel).findByText('reproduce')).toBeTruthy();
    // Focus stays on the row.
    expect(focusedTitle()).toBe('Task 1');
    await user.keyboard('j');
    expect(within(screen.getByRole('region', { name: 'Peek: WEB-2' })).getByText('No description')).toBeTruthy();
    await user.keyboard(' ');
    expect(peek()).toBeNull();
    await user.keyboard(' ');
    expect(peek()).not.toBeNull();
    await user.keyboard('{Escape}');
    expect(peek()).toBeNull();
    expect(selectedTitle()).toBe('Task 2');
  });

  it('leaves Space and the arrows to the peek’s text while it has focus, and gives the row its focus back', async () => {
    const { user } = await open([issue(1, { description: 'Long' }), issue(2)]);
    await user.keyboard('j ');
    const panel = screen.getByRole('region', { name: 'Peek: WEB-1' });
    const text = panel.querySelector<HTMLElement>('[data-scroll-keys]');
    text?.focus();
    await user.keyboard(' {ArrowDown}');
    expect(peek()).not.toBeNull();
    expect(selectedTitle()).toBe('Task 1');
    expect(document.activeElement).toBe(text);
    await user.keyboard('{Escape}');
    expect(peek()).toBeNull();
    expect(focusedTitle()).toBe('Task 1');
  });
});
