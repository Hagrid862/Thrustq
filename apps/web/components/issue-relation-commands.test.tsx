// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAnnouncements, resetAnnouncements } from '../lib/announce';
import { id, rows, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueRows } from '../lib/store/issue-fixture';
import { ANA, OLD, WEBSITE } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import type { SyncEngine } from '../lib/sync';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { CommandMenuProvider } from './command-menu-provider';
import { IssueCommands } from './issue-commands';
import { fakeEngine, OFFLINE, optionTexts } from './issue-picker-testing';

// The "⋯" menu and `⌘K` can leave the page (deleting and duplicating an issue), so they ask for the router.
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

const B = id('d5');
const C = id('d6');
const ARCHIVED = id('d8');

const issues: SyncRow<'issue'>[] = [
  ...issueRows.issue,
  { ...rows.issue(B, WEB, 43), title: 'Add dark mode' },
  { ...rows.issue(C, WEBSITE, 3), title: 'Update the footer', status: 'in_progress' },
  { ...rows.issue(ARCHIVED, OLD, 2), title: 'Old thing' },
];

type Setup = {
  relations?: SyncRow<'issue_relation'>[];
  issueId?: string;
  engine?: SyncEngine | null;
  issue?: Partial<SyncRow<'issue'>>;
};

function setup({ relations = [], issueId = ISSUE, engine, issue }: Setup = {}) {
  const fake = fakeEngine();
  const user = userEvent.setup();
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({
      ...issueRows,
      issue: issues.map((row) => (row.id === issueId ? { ...row, ...issue } : row)),
      issue_relation: relations,
    });
    tx.setStatus('ready');
  });
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: id('1') }}>
        <SyncEngineProvider value={engine === undefined ? fake.engine : engine}>
          <CommandMenuProvider>
            <IssueCommands issueId={issueId} workspace="acme" />
            <button type="button">Page</button>
          </CommandMenuProvider>
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user, mutate: fake.mutate, store };
}

const open = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.keyboard('{Control>}k{/Control}');
  await screen.findByRole('dialog', { name: 'Command menu' });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
};
const titles = () => optionTexts(screen.queryByRole('listbox') ?? document.body);
const chip = () => within(screen.getByRole('dialog')).queryByRole('button', { name: /, back$/ })?.textContent;
const said = () => getAnnouncements().map((entry) => entry.text);

/** Opens the step of `command` and searches `text`. */
async function search(user: ReturnType<typeof userEvent.setup>, command: string, text: string) {
  await open(user);
  await user.keyboard(`${command}{Enter}`);
  await user.keyboard(text);
}

describe('relations in the command menu (P15)', () => {
  afterEach(() => {
    cleanup();
    resetAnnouncements();
    vi.unstubAllGlobals();
  });

  it('finds the four commands by the start of their titles, and each opens a step', async () => {
    const { user } = setup();
    await open(user);
    await user.keyboard('mark as');
    // "Copy as Markdown" answers the same two words, after them.
    expect(titles()).toEqual([
      'WEB-42Mark as blocked by…',
      'WEB-42Mark as blocking…',
      'WEB-42Mark as duplicate of…',
      'WEB-42Copy as Markdown',
    ]);
    await user.keyboard('{Control>}a{/Control}relate');
    expect(titles()).toEqual(['WEB-42Relate to…']);
    await user.keyboard('{Enter}');
    expect(chip()).toBe('Related to');
    expect(screen.getByRole('combobox').getAttribute('placeholder')).toBe('Find the issue it relates to…');
  });

  it('does not let a word of an issue title reach them: "mark" alone or "block" find none of them', async () => {
    const { user } = setup();
    await open(user);
    await user.keyboard('block');
    expect(titles().join(' ')).not.toContain('Mark as');
  });

  it('marks the issue as blocked by another: the other one blocks this one', async () => {
    const { user, mutate } = setup();
    await search(user, 'mark as blocked by', 'dark');
    expect(chip()).toBe('Blocked by');
    expect(titles()).toEqual(['WEB-43Add dark mode']);
    await user.keyboard('{Enter}');
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate).toHaveBeenCalledWith('issue_relation.add', { issue_id: B, related_issue_id: ISSUE, type: 'blocks' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(said()).toEqual(['Blocked by WEB-43']);
  });

  it('marks the issue as blocking another', async () => {
    const { user, mutate } = setup();
    await search(user, 'mark as blocking', 'footer');
    await user.keyboard('{Enter}');
    expect(mutate).toHaveBeenCalledWith('issue_relation.add', { issue_id: ISSUE, related_issue_id: C, type: 'blocks' });
    await waitFor(() => expect(said()).toEqual(['Blocking SITE-3']));
  });

  it('relates the issue to another', async () => {
    const { user, mutate } = setup();
    await search(user, 'relate to', 'dark');
    await user.keyboard('{Enter}');
    expect(mutate).toHaveBeenCalledWith('issue_relation.add', {
      issue_id: ISSUE,
      related_issue_id: B,
      type: 'related',
    });
    await waitFor(() => expect(said()).toEqual(['Related to WEB-43']));
  });

  it('marks the issue as a duplicate with two mutations, the relation first and then Canceled', async () => {
    const { user, mutate } = setup();
    await search(user, 'mark as duplicate of', 'dark');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(2));
    expect(mutate.mock.calls).toEqual([
      ['issue_relation.add', { issue_id: ISSUE, related_issue_id: B, type: 'duplicate_of' }],
      ['issue.set_status', { issue_id: ISSUE, status: 'canceled' }],
    ]);
    expect(said()).toEqual(['Marked as a duplicate of WEB-43 and canceled']);
  });

  it('does not cancel an issue that is Canceled already', async () => {
    const { user, mutate } = setup({ issue: { status: 'canceled' } });
    await search(user, 'mark as duplicate of', 'dark');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
    expect(mutate).toHaveBeenCalledWith('issue_relation.add', {
      issue_id: ISSUE,
      related_issue_id: B,
      type: 'duplicate_of',
    });
    // Nothing was canceled, so nothing says so.
    expect(said()).toEqual(['Marked as a duplicate of WEB-43']);
  });

  it('does not cancel when the relation could not be queued', async () => {
    const reportError = vi.fn();
    vi.stubGlobal('reportError', reportError);
    const { user, mutate } = setup();
    mutate.mockRejectedValueOnce(new Error('queue write failed'));
    await search(user, 'mark as duplicate of', 'dark');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(reportError).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mutate).toHaveBeenCalledTimes(1);
  });

  it('does not list the issue itself or an issue of an archived project', async () => {
    const { user } = setup();
    await search(user, 'relate to', 'login');
    expect(titles()).toEqual([]);
    await user.keyboard('{Control>}a{/Control}old thing');
    expect(titles()).toEqual([]);
    await user.keyboard('{Control>}a{/Control}rotate');
    expect(titles()).toEqual(['SEC-7Rotate keys']);
  });

  it('marks what is related already as Current and sends nothing for it', async () => {
    const { user, mutate } = setup({ relations: [rows.issueRelation(id('r1'), B, ISSUE, 'blocks')] });
    await search(user, 'mark as blocked by', 'dark');
    expect(titles()).toEqual(['WEB-43Add dark modeCurrent']);
    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mutate).not.toHaveBeenCalled();
    cleanup();
    // Blocked by it is not "blocking" it: the other direction is a new relation.
    const second = setup({ relations: [rows.issueRelation(id('r1'), B, ISSUE, 'blocks')] });
    await search(second.user, 'mark as blocking', 'dark');
    expect(titles()).toEqual(['WEB-43Add dark mode']);
  });

  it('is not listed while sync cannot change anything, or for an issue of an archived project', async () => {
    const stopped = setup({ engine: null });
    await open(stopped.user);
    expect(titles().join(' ')).not.toContain('Mark as');
    cleanup();
    const archived = setup({ issueId: ARCHIVED });
    await open(archived.user);
    expect(titles().join(' ')).not.toContain('Mark as');
    expect(titles().join(' ')).not.toContain('Relate to');
  });

  it('works offline: the mutations are queued like any other', async () => {
    const fake = fakeEngine(undefined, OFFLINE);
    const { user, mutate } = setup({ engine: fake.engine });
    expect(mutate).not.toHaveBeenCalled();
    await search(user, 'relate to', 'dark');
    await user.keyboard('{Enter}');
    expect(fake.mutate).toHaveBeenCalledWith('issue_relation.add', {
      issue_id: ISSUE,
      related_issue_id: B,
      type: 'related',
    });
  });
});
