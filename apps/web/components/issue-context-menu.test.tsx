// @vitest-environment jsdom
/**
 * The context menu of rows and cards (#694) on the real sync engine: what a right-click and `Shift+F10` open, what a
 * pick changes, the marked rows, and where the browser's own menu stays.
 */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { rows, useFreshIndexedDb, WEB } from '../lib/local-db/testing';
import { issueRows } from '../lib/store/issue-fixture';
import { setViewportWidth } from '../lib/testing/viewport';
import { clearToasts } from '../lib/toast';
import { clearSelectionMemory } from '../lib/use-selection';
import { closeEngines, issue, issueId, openBulk } from './bulk-testing';
import { IssueContextMenu } from './issue-context-menu';
import { loadIssueBoard } from './lazy-issue-board';
import { ProjectBoard } from './project-board';
import { ProjectIssueList } from './project-issue-list';

vi.mock('next/navigation', () => ({
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/acme',
}));
vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => ({ open: vi.fn() }) }));

const list = <ProjectIssueList projectId={WEB} workspace="acme" />;
const board = <ProjectBoard projectId={WEB} workspace="acme" />;

const rowOf = (n: number) => screen.getByRole('group', { name: new RegExp(`^WEB-${n}: `) });
const cardOf = (n: number) => screen.getByRole('listitem', { name: new RegExp(`^WEB-${n}: `) });
const menu = (name = 'Issue actions') => screen.findByRole('menu', { name });
const item = (within_: HTMLElement, name: string | RegExp) => within(within_).getByRole('menuitem', { name });
const value = (within_: HTMLElement, name: string | RegExp) => within(within_).getByRole('menuitemradio', { name });

type Stored = { row: (e: 'issue', id: string) => { status: string; priority: string } | undefined };
const stored = (store: Stored, n: number) => store.row('issue', issueId(n));

beforeAll(() => loadIssueBoard());

beforeEach(() => {
  useFreshIndexedDb();
  window.localStorage.clear();
  setViewportWidth(1440);
});
afterEach(() => {
  closeEngines();
  clearSelectionMemory();
  cleanup();
  clearToasts();
});

const two = () => [issue(1), issue(2)];

describe('the context menu of a list row', () => {
  it('opens on a right-click, selects the row and lists what can be done with its issue', async () => {
    await openBulk(two(), list);
    fireEvent.contextMenu(rowOf(2));

    const popup = await menu();
    // The rows are out of the accessibility tree behind the open menu.
    expect(document.querySelector('[data-selected] a')?.textContent).toBe('Task 2');
    for (const name of [
      'Open',
      'Open in new tab',
      /^Set status/,
      /^Set priority/,
      /^Assign to$/,
      /^Assign to me/,
      /^Add labels/,
      'Copy issue ID',
      'Copy link',
      'Copy git branch name',
      'Copy prompt',
      /^Duplicate issue/,
      /^Archive issue/,
      /^Delete issue/,
    ])
      await waitFor(() => item(popup, name));
    // Parent and relation commands stay in the command menu.
    expect(within(popup).queryByRole('menuitem', { name: /parent|block|relat|duplicate of/i })).toBeNull();
  });

  it('asks before it deletes, once the menu is gone', async () => {
    const { user } = await openBulk(two(), list);
    fireEvent.contextMenu(rowOf(1));

    await user.click(await waitFor(async () => item(await menu(), /^Delete issue/)));

    expect(await screen.findByRole('alertdialog', { name: 'Delete WEB-1?' })).toBeDefined();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('sets the status from its submenu, the current one checked', async () => {
    const { store, user } = await openBulk(two(), list);
    fireEvent.contextMenu(rowOf(1));
    const popup = await menu();
    await user.click(await waitFor(() => item(popup, /^Set status/)));

    const statuses = await screen.findByRole('menu', { name: /^Set status/ });
    expect(value(statuses, /Todo/).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(value(statuses, /In Progress/));

    await waitFor(() => expect(stored(store, 1)?.status).toBe('in_progress'));
    expect(stored(store, 2)?.status).toBe('todo');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(rowOf(1)));
  });

  it('sets the estimate from its submenu where the team estimates', async () => {
    const { store, user } = await openBulk(two(), list);
    act(() => {
      store.batch((tx) => {
        const [team] = store.rows('team');
        tx.putConfirmed('team', { ...(team ?? rows.team()), estimate_scale: 'linear' });
      });
    });
    fireEvent.contextMenu(rowOf(1));
    const popup = await menu();
    await user.click(await waitFor(() => item(popup, /^Set estimate/)));
    const estimates = await screen.findByRole('menu', { name: /^Set estimate/ });
    fireEvent.click(value(estimates, /3 points/));
    await waitFor(() => expect(store.row('issue', issueId(1))?.estimate).toBe(3));
    expect(store.row('issue', issueId(2))?.estimate).toBeNull();
  });

  it('opens from the keyboard on the focused row', async () => {
    const { user } = await openBulk(two(), list);
    await user.keyboard('j');
    await user.keyboard('{Shift>}{F10}{/Shift}');
    await menu();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(rowOf(1)));
  });

  it('acts on every marked issue when its row is one of them', async () => {
    const { store, user } = await openBulk([issue(1), issue(2), issue(3)], list);
    await user.keyboard('jxjx');
    fireEvent.contextMenu(rowOf(2));

    const popup = await menu('Actions for 2 issues');
    expect(within(popup).queryByRole('menuitem', { name: 'Open' })).toBeNull();
    await user.click(await waitFor(() => item(popup, /^Set priority/)));
    fireEvent.click(value(await screen.findByRole('menu', { name: /^Set priority/ }), /Urgent/));

    await waitFor(() => expect(stored(store, 1)?.priority).toBe('urgent'));
    expect(stored(store, 2)?.priority).toBe('urgent');
    expect(stored(store, 3)?.priority).toBe('none');
  });

  it('acts on a row that is not marked alone', async () => {
    const { user } = await openBulk([issue(1), issue(2), issue(3)], list);
    await user.keyboard('jxjx');
    fireEvent.contextMenu(rowOf(3));
    await menu();
  });

  it('closes when its row leaves the list', async () => {
    const { store } = await openBulk(two(), list);
    fireEvent.contextMenu(rowOf(1));
    await menu();
    // Deleted on another device.
    act(() => {
      store.batch((tx) => {
        tx.replaceConfirmed({ ...issueRows, issue: [issue(2)], issue_label: [] });
      });
    });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  it('leaves the browser the menu key beside the rows', async () => {
    await openBulk(two(), list);
    const header = screen.getByRole('button', { name: /^Todo/ });
    expect(fireEvent.keyDown(header, { key: 'F10', shiftKey: true })).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('leaves the browser its own menu beside the rows', async () => {
    await openBulk(two(), list);
    const header = screen.getByRole('button', { name: /^Todo/ });

    // `fireEvent` answers false when something called `preventDefault`.
    expect(fireEvent.contextMenu(header)).toBe(true);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('the context menu of a board card', () => {
  it('opens on a right-click and changes the card', async () => {
    const { store, user } = await openBulk(two(), board);
    fireEvent.contextMenu(cardOf(2));

    const popup = await menu();
    await user.click(await waitFor(() => item(popup, /^Set status/)));
    fireEvent.click(value(await screen.findByRole('menu', { name: /^Set status/ }), /Done/));

    await waitFor(() => expect(stored(store, 2)?.status).toBe('done'));
  });

  it('asks before it moves the issue, once the menu is gone', async () => {
    const { user } = await openBulk(two(), board);
    fireEvent.contextMenu(cardOf(1));

    const popup = await menu();
    await user.click(await waitFor(() => item(popup, /^Move to project/)));
    const projects = await screen.findByRole('menu', { name: /^Move to project/ });
    fireEvent.click(within(projects).getAllByRole('menuitem')[0] as HTMLElement);

    expect(await screen.findByRole('dialog', { name: /^Move WEB-1 to / })).toBeDefined();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('opens nothing for a long press beside the cards', async () => {
    await openBulk(two(), board);
    fireEvent.touchStart(screen.getByRole('group', { name: /^Todo\b/ }), { touches: [{ clientX: 10, clientY: 10 }] });
    // Longer than the 500 ms a long press takes.
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('opens on a long press', async () => {
    await openBulk(two(), board);
    fireEvent.touchStart(cardOf(1), { touches: [{ clientX: 10, clientY: 10 }] });
    await menu();
  });
});

describe('a long press that also picked the card up', () => {
  const selection = {
    marked: new Set<string>(),
    markedIds: [],
    select: () => {},
    has: () => true,
    elementOf: () => undefined,
  };
  const held = (
    <IssueContextMenu workspace="acme" selection={selection} held={() => true}>
      <div>
        <div data-item-key={issueId(1)}>Card</div>
      </div>
    </IssueContextMenu>
  );
  const press = async () => {
    await openBulk(two(), held);
    const card = screen.getByText('Card');
    fireEvent.touchStart(card, { touches: [{ clientX: 10, clientY: 10 }] });
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(screen.queryByRole('menu')).toBeNull();
    return card;
  };

  it('opens its menu when the finger lifts where it was, without a click', async () => {
    const card = await press();
    // `fireEvent` answers false when something called `preventDefault`.
    expect(fireEvent.touchEnd(card)).toBe(false);
    await menu();
  });

  it('opens nothing when the finger moves on to drag the card', async () => {
    const card = await press();
    fireEvent.touchMove(card, { touches: [{ clientX: 60, clientY: 10 }] });
    fireEvent.touchEnd(card);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
