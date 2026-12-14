// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAnnouncements, resetAnnouncements } from '../lib/announce';
import { id, rows, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueRows } from '../lib/store/issue-fixture';
import { ANA, BEN, OLD, OPS, WEBSITE } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import type { SyncEngine } from '../lib/sync';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { fakeEngine } from './issue-picker-testing';
import { IssueRelations } from './issue-relations';

vi.mock('next/navigation', () => ({ useParams: () => ({ workspace: 'acme' }), useRouter: () => ({ push: vi.fn() }) }));

const B = id('d5');
const C = id('d6');
const SECRET = id('d7');
const ARCHIVED = id('d8');

const issues = [
  ...issueRows.issue,
  { ...rows.issue(B, WEB, 43), title: 'Add dark mode', status: 'in_progress' as const },
  { ...rows.issue(C, WEBSITE, 3), title: 'Update the footer' },
  { ...rows.issue(SECRET, OPS, 1), title: 'Secret plan' },
  { ...rows.issue(ARCHIVED, OLD, 2), title: 'Old thing' },
];

function storeWith(relations: SyncRow<'issue_relation'>[]) {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ ...issueRows, issue: issues, issue_relation: relations });
    tx.setStatus('ready');
  });
  return store;
}

type Setup = { relations: SyncRow<'issue_relation'>[]; userId?: string; engine?: SyncEngine | null; issueId?: string };

function setup({ relations, userId = ANA, engine, issueId = ISSUE }: Setup) {
  const fake = fakeEngine();
  const user = userEvent.setup();
  const store = storeWith(relations);
  const issue = store.row('issue', issueId) as SyncRow<'issue'>;
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId, workspaceId: id('1') }}>
        <SyncEngineProvider value={engine === undefined ? fake.engine : engine}>
          <button type="button" data-issue-menu="">
            More
          </button>
          <IssueRelations issue={issue} workspace="acme" />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user, store, mutate: fake.mutate };
}

const block = () => screen.queryByRole('region', { name: 'Relations' });
const groupTitles = () =>
  within(block() as HTMLElement)
    .queryAllByRole('heading', { level: 3 })
    .map((h) => h.textContent);
const links = () =>
  within(block() as HTMLElement)
    .getAllByRole('link')
    .map((link) => link.textContent);

const ALL = [
  rows.issueRelation(id('r1'), C, ISSUE, 'blocks'),
  rows.issueRelation(id('r2'), ISSUE, B, 'blocks'),
  rows.issueRelation(id('r3'), ISSUE, C, 'related'),
  rows.issueRelation(id('r4'), ISSUE, B, 'duplicate_of'),
];

describe('IssueRelations', () => {
  afterEach(() => {
    cleanup();
    resetAnnouncements();
  });

  it('shows nothing while the issue has no relation', () => {
    setup({ relations: [] });
    expect(block()).toBeNull();
  });

  it('groups the relations as Blocked by, Blocks, Related and Duplicate of, with ID and title and a link', () => {
    setup({ relations: ALL });
    expect(screen.getByRole('heading', { level: 2, name: 'Relations' })).toBeTruthy();
    expect(groupTitles()).toEqual(['Blocked by', 'Blocks', 'Related', 'Duplicate of']);
    expect(links()).toEqual([
      'SITE-3Update the footer',
      'WEB-43Add dark mode',
      'SITE-3Update the footer',
      'WEB-43Add dark mode',
    ]);
    // The status shows in the link's name, as for a sub-issue.
    expect(screen.getAllByRole('link', { name: /WEB-43/ })[0]?.getAttribute('href')).toBe('/acme/issue/WEB-43');
    expect(
      within(screen.getAllByRole('link', { name: /WEB-43/ })[0] as HTMLElement).getByRole('img', {
        name: 'In Progress',
      }),
    );
  });

  it('reads the other end of a relation: the issue blocked, and the duplicate', () => {
    setup({ relations: ALL, issueId: B });
    expect(groupTitles()).toEqual(['Blocked by', 'Duplicated by']);
    expect(links()).toEqual(['WEB-42Fix the login', 'WEB-42Fix the login']);
  });

  it('leaves out a relation to an issue the person cannot see, and the one the copy does not hold', () => {
    const relations = [
      rows.issueRelation(id('r1'), SECRET, ISSUE, 'blocks'),
      rows.issueRelation(id('r2'), ISSUE, id('d99'), 'related'),
    ];
    setup({ relations, userId: BEN });
    expect(block()).toBeNull();
    expect(screen.queryByText('Secret plan')).toBeNull();
    cleanup();
    // Ana owns the workspace and sees both projects: the first one shows.
    setup({ relations, userId: ANA });
    expect(links()).toEqual(['OPS-1Secret plan']);
  });

  it('has a remove button per relation with a name that says which, reachable with Tab', async () => {
    const { user } = setup({ relations: ALL });
    expect(
      screen.getAllByRole('button', { name: /^Remove relation/ }).map((b) => b.getAttribute('aria-label')),
    ).toEqual([
      'Remove relation: blocked by SITE-3',
      'Remove relation: blocks WEB-43',
      'Remove relation: related to SITE-3',
      'Remove relation: duplicate of WEB-43',
    ]);
    // Links and remove buttons alternate in the tab order, in reading order.
    await user.tab();
    await user.tab();
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove relation: blocked by SITE-3' }));
  });

  it('removes each type with the row’s own columns, from the keyboard, and announces it', async () => {
    const { user, mutate } = setup({ relations: ALL });
    const press = async (name: string) => {
      screen.getByRole('button', { name }).focus();
      await user.keyboard('{Enter}');
    };
    await press('Remove relation: blocked by SITE-3');
    expect(mutate).toHaveBeenLastCalledWith('issue_relation.remove', {
      issue_id: C,
      related_issue_id: ISSUE,
      type: 'blocks',
    });
    await press('Remove relation: blocks WEB-43');
    expect(mutate).toHaveBeenLastCalledWith('issue_relation.remove', {
      issue_id: ISSUE,
      related_issue_id: B,
      type: 'blocks',
    });
    await press('Remove relation: related to SITE-3');
    expect(mutate).toHaveBeenLastCalledWith('issue_relation.remove', {
      issue_id: ISSUE,
      related_issue_id: C,
      type: 'related',
    });
    await press('Remove relation: duplicate of WEB-43');
    expect(mutate).toHaveBeenLastCalledWith('issue_relation.remove', {
      issue_id: ISSUE,
      related_issue_id: B,
      type: 'duplicate_of',
    });
    expect(mutate).toHaveBeenCalledTimes(4);
    await waitFor(() =>
      expect(getAnnouncements().map((entry) => entry.text)).toEqual([
        // The region keeps the last three.
        'Removed relation: blocks WEB-43',
        'Removed relation: related to SITE-3',
        'Removed relation: duplicate of WEB-43',
      ]),
    );
  });

  it('removes the row at once, moves focus to the next remove button, then to the one before, then to the issue menu', async () => {
    const relations = [
      rows.issueRelation(id('r1'), ISSUE, B, 'blocks'),
      rows.issueRelation(id('r2'), ISSUE, C, 'related'),
    ];
    const { user, mutate } = setup({ relations });
    // The fake engine doesn't touch the store: do what the optimistic layer does.
    const first = screen.getByRole('button', { name: 'Remove relation: blocks WEB-43' });
    first.focus();
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove relation: related to SITE-3' }));
    expect(mutate).toHaveBeenCalledTimes(1);
    await user.keyboard('{Enter}');
    // The first row is still in the (fake) copy, so it is the one before; with the real store it would be gone.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove relation: blocks WEB-43' }));
  });

  it('moves focus to the issue menu when the last relation is removed', async () => {
    const { user } = setup({ relations: [rows.issueRelation(id('r1'), ISSUE, B, 'blocks')] });
    screen.getByRole('button', { name: 'Remove relation: blocks WEB-43' }).focus();
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'More' }));
  });

  it('shows the relations but no remove button while the person cannot change anything', () => {
    setup({ relations: ALL, engine: null });
    expect(links()).toHaveLength(4);
    expect(screen.queryAllByRole('button', { name: /^Remove relation/ })).toEqual([]);
  });

  it('has no remove button for a relation to an issue of an archived project', () => {
    setup({
      relations: [rows.issueRelation(id('r1'), ISSUE, ARCHIVED, 'related'), rows.issueRelation(id('r2'), ISSUE, B)],
    });
    expect(links()).toEqual(['WEB-43Add dark mode', 'OLD-2Old thing']);
    expect(
      screen.getAllByRole('button', { name: /^Remove relation/ }).map((b) => b.getAttribute('aria-label')),
    ).toEqual(['Remove relation: blocks WEB-43']);
  });
});
