// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAnnouncements, resetAnnouncements } from '../lib/announce';
import { setBranchCopyDoes } from '../lib/git/preference';
import { COPY_BLOCKED_TEXT } from '../lib/issue/copy';
import { id } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { BUG, FEATURE, ISSUE, issueRows, issueStore } from '../lib/store/issue-fixture';
import { ANA, BEN, SECURITY, WEBSITE } from '../lib/store/sidebar-fixture';
import type { Store } from '../lib/store/store';
import type { SyncEngine } from '../lib/sync';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { commandTitles, rowShortcut } from '../lib/testing/command-menu';
import { toast } from '../lib/toast';
import { CommandMenuProvider } from './command-menu-provider';
import { IssueCommands } from './issue-commands';
import { fakeEngine, type IDLE, OFFLINE } from './issue-picker-testing';

// The "⋯" menu and `⌘K` can leave the page (deleting and duplicating an issue), so they ask for the router.
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

const WEB_ISSUE = issueRows.issue[0] as SyncRow<'issue'>;
const SECURITY_ISSUE = issueRows.issue[1] as SyncRow<'issue'>;

type Setup = {
  store?: Store;
  userId?: string;
  issueId?: string | null;
  engine?: SyncEngine | null;
  status?: typeof IDLE;
};

function setup({ store = issueStore(), userId = ANA, issueId = ISSUE, engine, status }: Setup = {}) {
  const fake = fakeEngine(undefined, status);
  const user = userEvent.setup();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId, workspaceId: id('1') }}>
        <SyncEngineProvider value={engine === undefined ? fake.engine : engine}>
          <CommandMenuProvider>
            <IssueCommands issueId={issueId} workspace="acme" />
            <button type="button">Page</button>
          </CommandMenuProvider>
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user, store, mutate: fake.mutate };
}

const open = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.keyboard('{Control>}k{/Control}');
  await screen.findByRole('dialog', { name: 'Command menu' });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
};
const titles = commandTitles;
const said = () => getAnnouncements().map((entry) => entry.text);
const chip = () => within(screen.getByRole('dialog')).queryByRole('button', { name: /, back$/ })?.textContent;

describe('IssueCommands in the command menu', () => {
  afterEach(() => {
    cleanup();
    resetAnnouncements();
    vi.restoreAllMocks();
    vi.mocked(toast).mockClear();
  });

  it('lists the issue actions of the selected issue with the keys of the shortcut table', async () => {
    const { user } = setup();
    await open(user);
    expect(titles()).toEqual([
      'WEB-42 Set status…',
      'WEB-42 Set priority…',
      'WEB-42 Assign to…',
      'WEB-42 Assign to me',
      'WEB-42 Add labels…',
      'WEB-42 Set due date…',
      'WEB-42 Move to project…',
      'WEB-42 Unsubscribe',
      'WEB-42 Remind me…',
      'WEB-42 Mark as blocked by…',
      'WEB-42 Mark as blocking…',
      'WEB-42 Relate to…',
      'WEB-42 Mark as duplicate of…',
      'WEB-42 Set parent…',
      'WEB-42 Duplicate issue',
      'WEB-42 Archive issue',
      'WEB-42 Delete issue…',
      'WEB-42 Copy issue ID',
      'WEB-42 Copy link',
      'WEB-42 Copy git branch name',
      'WEB-42 Copy as Markdown',
      'WEB-42 Copy prompt',
    ]);
    // The keys are the table's, not strings of the menu's own.
    expect(screen.getAllByRole('option').map(rowShortcut)).toEqual([
      'S',
      'P',
      'A',
      'I',
      'L',
      'Shift D',
      null,
      null,
      'Shift H',
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      'Control Shift Period',
      null,
      null,
    ]);
    expect(screen.getByRole('group', { name: 'Issue' })).toBeTruthy();
  });

  it('lists nothing without an issue or for an issue the copy does not hold', async () => {
    for (const options of [{ issueId: null }, { issueId: 'missing' }] satisfies Setup[]) {
      const { user } = setup(options);
      await open(user);
      expect(screen.queryAllByRole('option')).toEqual([]);
      cleanup();
    }
  });

  it('sets the status through a step, listing the pickers statuses in order with the current one marked', async () => {
    const { user, mutate } = setup();
    screen.getByRole('button', { name: 'Page' }).focus();
    await open(user);
    await user.keyboard('status{Enter}');
    expect(chip()).toBe('Set status');
    expect(titles()).toEqual(['Backlog', 'TodoCurrent', 'In Progress', 'In Review', 'Done', 'Canceled']);
    await user.keyboard('prog{Enter}');
    expect(mutate).toHaveBeenCalledWith('issue.set_status', { issue_id: ISSUE, status: 'in_progress' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Page' }));
  });

  it('sends nothing for the status the issue already has', async () => {
    const { user, mutate } = setup();
    await open(user);
    await user.keyboard('status{Enter}todo{Enter}');
    expect(mutate).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('sets the priority through a step', async () => {
    const { user, mutate } = setup();
    await open(user);
    await user.keyboard('priority{Enter}');
    expect(chip()).toBe('Set priority');
    expect(titles()).toEqual(['Urgent', 'High', 'MediumCurrent', 'Low', 'No priority']);
    await user.keyboard('urgent{Enter}');
    expect(mutate).toHaveBeenCalledWith('issue.set_priority', { issue_id: ISSUE, priority: 'urgent' });
  });

  it('lists who can see the project in the assign step, and sends nothing for the current assignee', async () => {
    const { user, mutate } = setup();
    await open(user);
    await user.keyboard('assign to{Enter}');
    expect(chip()).toBe('Assign to');
    // "Assign to me" has its own row, "Unassigned" and the people; Ben is the current assignee.
    expect(titles()).toEqual(['Assign to me', 'Unassigned', 'Ana', 'BenCurrent']);
    await user.keyboard('ben{ArrowDown}{Enter}');
    expect(mutate).not.toHaveBeenCalled();
  });

  it('unassigns', async () => {
    const { user, mutate } = setup();
    await open(user);
    await user.keyboard('assign to{Enter}unassigned{Enter}');
    expect(mutate).toHaveBeenCalledWith('issue.set_assignee', { issue_id: ISSUE, assignee_id: null });
  });

  it('assigns to you in one step, and not when it is already you', async () => {
    const { user, mutate } = setup();
    await open(user);
    await user.keyboard('assign to me{Enter}');
    expect(mutate).toHaveBeenCalledWith('issue.set_assignee', { issue_id: ISSUE, assignee_id: ANA });
    cleanup();

    const store = issueStore();
    store.batch((tx) => {
      tx.replaceConfirmed({ ...issueRows, issue: [{ ...WEB_ISSUE, assignee_id: ANA }] });
    });
    const again = setup({ store });
    await open(again.user);
    expect(titles().join(' ')).not.toContain('Assign to me');
    await again.user.keyboard('assign to{Enter}');
    expect(titles().join(' ')).not.toContain('Assign to me');
    expect(titles().filter((text) => text.endsWith('Current'))).toEqual(['AnaCurrent']);
  });

  it('does not run "Assign to me" for a fragment of another command, like "me" for Members', async () => {
    const { user, mutate } = setup();
    await open(user);
    await user.keyboard('me');
    expect(titles().join(' ')).not.toContain('Assign to me');
    await user.keyboard('{Enter}');
    expect(mutate).not.toHaveBeenCalledWith('issue.set_assignee', expect.anything());
  });

  it('offers "Assign to me" to a member of a private project, for its issue', async () => {
    const store = issueStore();
    store.batch((tx) => {
      tx.replaceConfirmed({
        ...issueRows,
        issue: [{ ...SECURITY_ISSUE, project_id: SECURITY, assignee_id: null }],
      });
    });
    const { user, mutate } = setup({ store, userId: BEN, issueId: SECURITY_ISSUE.id });
    await open(user);
    await user.keyboard('assign to me{Enter}');
    expect(mutate).toHaveBeenCalledWith('issue.set_assignee', { issue_id: SECURITY_ISSUE.id, assignee_id: BEN });
  });

  it('adds a label that is not on the issue and removes one that is, one label at a time', async () => {
    const { user, mutate } = setup();
    await open(user);
    await user.keyboard('labels{Enter}');
    expect(chip()).toBe('Add labels');
    expect(titles()).toEqual(['BugOn this issue', 'Docs', 'Feature']);
    await user.keyboard('feat{Enter}');
    expect(mutate).toHaveBeenCalledWith('issue.add_label', { issue_id: ISSUE, label_id: FEATURE });
    cleanup();

    const again = setup();
    await open(again.user);
    await again.user.keyboard('labels{Enter}bug{Enter}');
    expect(again.mutate).toHaveBeenCalledWith('issue.remove_label', { issue_id: ISSUE, label_id: BUG });
    expect(again.mutate).toHaveBeenCalledTimes(1);
  });

  it('announces each accepted change politely, with the words of the pickers', async () => {
    const { user } = setup();
    await open(user);
    await user.keyboard('status{Enter}prog{Enter}');
    await waitFor(() => expect(said()).toEqual(['Status set to In Progress']));
    await open(user);
    await user.keyboard('priority{Enter}urgent{Enter}');
    await waitFor(() => expect(said().at(-1)).toBe('Priority set to Urgent'));
    await open(user);
    await user.keyboard('assign to me{Enter}');
    await waitFor(() => expect(said().at(-1)).toBe('Assigned to Ana'));
    await open(user);
    await user.keyboard('labels{Enter}feat{Enter}');
    await waitFor(() => expect(said().at(-1)).toBe('Labels: Bug, Feature'));
  });

  it('announces nothing for a status the issue already has', async () => {
    const { user } = setup();
    await open(user);
    await user.keyboard('status{Enter}todo{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(said()).toEqual([]);
  });

  it('does not list labels in a workspace that has none', async () => {
    const store = issueStore();
    store.batch((tx) => {
      tx.replaceConfirmed({ ...issueRows, label: [], issue_label: [] });
    });
    const { user } = setup({ store });
    await open(user);
    expect(titles().join(' ')).not.toContain('labels');
    expect(titles()).toHaveLength(21);
  });

  it('follows the issue in context: another issue gives its own ID and values', async () => {
    const { user } = setup({ issueId: SECURITY_ISSUE.id });
    await open(user);
    // The second fixture issue is in the private Security project, which Ana (an owner) sees.
    expect(titles()[0]).toBe('SEC-7 Set status…');
  });

  it('goes back from a step to the actions', async () => {
    const { user } = setup();
    await open(user);
    await user.keyboard('status{Enter}');
    await user.keyboard('{Escape}');
    expect(chip()).toBeUndefined();
    expect(titles()).toHaveLength(22);
  });

  it('stops listing when the registering page goes away', async () => {
    const { user } = setup();
    cleanup();
    const again = userEvent.setup();
    render(
      <StoreProvider store={issueStore()}>
        <CommandMenuProvider>
          <button type="button">Page</button>
        </CommandMenuProvider>
      </StoreProvider>,
    );
    await open(again);
    expect(screen.queryAllByRole('option')).toEqual([]);
    expect(user).toBeTruthy();
  });

  describe('Copy issue ID, link and prompt (F18, #127)', () => {
    const run = async (user: ReturnType<typeof userEvent.setup>, query: string) => {
      await open(user);
      await user.keyboard(`${query}{Enter}`);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    };

    it('finds the five copy commands for "copy", after the edits of the issue', async () => {
      const { user } = setup();
      await open(user);
      await user.keyboard('copy');
      expect(titles()).toEqual([
        'WEB-42 Copy issue ID',
        'WEB-42 Copy link',
        'WEB-42 Copy git branch name',
        'WEB-42 Copy as Markdown',
        'WEB-42 Copy prompt',
      ]);
    });

    it('does not list the copy commands for words that are no part of their titles', async () => {
      const { user } = setup();
      await open(user);
      // "link" is in the title, so Copy link answers; "url", "key" or "agent" are not, and Enter must not copy.
      for (const word of ['url', 'key', 'agent', 'md', 'address']) {
        await user.keyboard(word);
        expect(screen.queryAllByRole('option').filter((option) => option.textContent?.includes('Copy'))).toEqual([]);
        await user.keyboard('{Control>}a{/Control}{Backspace}');
      }
    });

    it('copies the ID with its toast', async () => {
      const { user } = setup();
      await run(user, 'copy issue id');
      expect(await navigator.clipboard.readText()).toBe('WEB-42');
      expect(toast).toHaveBeenCalledWith('Issue ID copied');
    });

    it('copies the address of the issue', async () => {
      const { user } = setup();
      await run(user, 'copy link');
      expect(await navigator.clipboard.readText()).toBe(`${window.location.origin}/acme/issue/WEB-42`);
      expect(toast).toHaveBeenCalledWith('Link copied');
    });

    it('copies the issue as Markdown', async () => {
      const { user } = setup();
      await run(user, 'copy as markdown');
      expect(await navigator.clipboard.readText()).toContain('# WEB-42: Fix the login');
      expect(toast).toHaveBeenCalledWith('Markdown copied');
    });

    it('copies the prompt, built from the local copy', async () => {
      const { user } = setup();
      await run(user, 'copy prompt');
      const copied = await navigator.clipboard.readText();
      expect(copied).toContain('# WEB-42: Fix the login');
      expect(copied).toContain(`- Link: ${window.location.origin}/acme/issue/WEB-42`);
      expect(toast).toHaveBeenCalledWith('Prompt copied');
    });

    it('shows the blocked-clipboard warning when the browser refuses', async () => {
      const { user } = setup();
      vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
      await run(user, 'copy link');
      expect(toast).toHaveBeenCalledWith(COPY_BLOCKED_TEXT, { kind: 'rollback' });
      expect(toast).not.toHaveBeenCalledWith('Link copied');
    });

    it('copies the git branch name, and changes nothing unless the person asked for that (#693)', async () => {
      const { user, mutate } = setup();
      await run(user, 'copy git branch');
      expect(await navigator.clipboard.readText()).toBe('ana/web-42-fix-the-login');
      expect(toast).toHaveBeenCalledWith('Branch name copied');
      expect(mutate).not.toHaveBeenCalled();
    });

    it('copies the branch name on Mod+Shift+. and then starts the issue and assigns it, when chosen', async () => {
      setBranchCopyDoes('start', true);
      setBranchCopyDoes('assign', true);
      const store = issueStore();
      store.batch((tx) => {
        tx.replaceConfirmed({
          ...issueRows,
          issue: issueRows.issue.map((row) => (row.id === ISSUE ? { ...row, status: 'todo' } : row)),
        });
      });
      const { mutate } = setup({ store });
      // With `Shift` the key types `>`: the physical key is what counts.
      fireEvent.keyDown(document.body, { key: '>', code: 'Period', ctrlKey: true, shiftKey: true });
      await waitFor(() => expect(mutate).toHaveBeenCalledTimes(2));
      expect(mutate.mock.calls.map(([name, args]) => [name, args])).toEqual([
        ['issue.set_status', { issue_id: ISSUE, status: 'in_progress' }],
        ['issue.set_assignee', { issue_id: ISSUE, assignee_id: ANA }],
      ]);
      expect(toast).toHaveBeenCalledWith('Branch name copied');
      setBranchCopyDoes('start', false);
      setBranchCopyDoes('assign', false);
    });

    it('neither starts nor assigns the issue when the branch name could not be copied', async () => {
      setBranchCopyDoes('start', true);
      setBranchCopyDoes('assign', true);
      const { user, mutate } = setup();
      vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
      await run(user, 'copy git branch');
      await waitFor(() => expect(toast).toHaveBeenCalledWith(COPY_BLOCKED_TEXT, { kind: 'rollback' }));
      expect(mutate).not.toHaveBeenCalled();
      setBranchCopyDoes('start', false);
      setBranchCopyDoes('assign', false);
    });

    it('is listed while the person cannot change anything, and works offline from the local copy', async () => {
      const { user, mutate } = setup({ engine: null });
      await open(user);
      expect(titles()).toEqual([
        'WEB-42 Copy issue ID',
        'WEB-42 Copy link',
        'WEB-42 Copy git branch name',
        'WEB-42 Copy as Markdown',
        'WEB-42 Copy prompt',
      ]);
      await user.keyboard('prompt{Enter}');
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Prompt copied'));
      expect(mutate).not.toHaveBeenCalled();
    });

    it('has no Copy issue ID for an issue the server has not numbered, and links it by its UUID', async () => {
      const store = issueStore();
      store.batch((tx) => {
        tx.replaceConfirmed({
          ...issueRows,
          issue: issueRows.issue.map((row) => (row.id === ISSUE ? { ...row, number: 0 } : row)),
        });
      });
      const { user } = setup({ store });
      await open(user);
      await user.keyboard('copy');
      expect(titles()).toEqual(['WEB-? Copy link', 'WEB-? Copy as Markdown', 'WEB-? Copy prompt']);
      await user.keyboard('{Enter}');
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Link copied'));
      expect(await navigator.clipboard.readText()).toBe(`${window.location.origin}/acme/issue/${ISSUE}`);
    });
  });

  describe('Move to project (F14, #116)', () => {
    it('lists the projects the person sees, except the issue’s own, grouped under Projects', async () => {
      const { user } = setup();
      await open(user);
      await user.keyboard('move{Enter}');
      expect(chip()).toBe('Move to project');
      expect(screen.getByRole('combobox').getAttribute('placeholder')).toBe('Find a project…');
      expect(screen.getByRole('group', { name: 'Projects' })).toBeTruthy();
      expect(titles()).toEqual(['Mobile', 'Ops', 'Security', 'Website']);
    });

    it('is found by the start of its title only, so a word of an issue title keeps Enter for that issue', async () => {
      const { user } = setup();
      await open(user);
      for (const word of ['transfer', 'team', 'project', 'proj']) {
        await user.keyboard(word);
        expect(
          screen.queryAllByRole('option').filter((option) => option.textContent?.includes('Move to project')),
        ).toEqual([]);
        await user.keyboard('{Control>}a{/Control}{Backspace}');
      }
      await user.keyboard('mov');
      expect(titles()).toContain('WEB-42 Move to project…');
    });

    it('filters by name or prefix and asks before moving, naming the new ID and the unassign notice', async () => {
      const { user, mutate } = setup();
      await open(user);
      await user.keyboard('move{Enter}site{Enter}');
      expect(mutate).not.toHaveBeenCalled();
      const dialog = await screen.findByRole('dialog', { name: 'Move WEB-42 to Website?' });
      expect(dialog.textContent).toContain('WEB-42 will get a new ID in Website. Links to WEB-42 will keep working.');
      // Ben, the assignee, sees Website.
      expect(dialog.textContent).not.toContain('unassigned');
      await user.click(within(dialog).getByRole('button', { name: 'Move issue' }));
      expect(mutate).toHaveBeenCalledWith('issue.move', { issue_id: ISSUE, project_id: WEBSITE });
    });

    it('says before confirming that an assignee who cannot see the target will be unassigned', async () => {
      const { user, mutate } = setup();
      await open(user);
      await user.keyboard('move{Enter}ops{Enter}');
      const dialog = await screen.findByRole('dialog', { name: 'Move WEB-42 to Ops?' });
      expect(dialog.textContent).toContain('Ben will be unassigned.');
      expect(mutate).not.toHaveBeenCalled();
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(mutate).not.toHaveBeenCalled();
    });

    it('opens the confirmation after the menu is gone and gives focus back to the page', async () => {
      const { user } = setup();
      screen.getByRole('button', { name: 'Page' }).focus();
      await open(user);
      await user.keyboard('move{Enter}sec{Enter}');
      const dialog = await screen.findByRole('dialog', { name: 'Move WEB-42 to Security?' });
      expect(screen.queryByRole('dialog', { name: 'Command menu' })).toBeNull();
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Page' })));
    });

    it('is disabled offline with the message and does nothing', async () => {
      const { user, mutate } = setup({ status: OFFLINE });
      await open(user);
      const row = screen.getByRole('option', { name: /Move to project/ });
      expect(row.getAttribute('aria-disabled')).toBe('true');
      expect(row.textContent).toContain('Needs a connection');
      await user.keyboard('move{Enter}');
      // Still the first level: no step opened, no dialog.
      expect(chip()).toBeUndefined();
      expect(screen.queryByRole('dialog', { name: /Move WEB-42/ })).toBeNull();
      expect(mutate).not.toHaveBeenCalled();
    });

    it('is not listed for an issue the server has not numbered yet', async () => {
      const store = issueStore();
      store.batch((tx) => {
        tx.replaceConfirmed({
          ...issueRows,
          issue: issueRows.issue.map((row) => (row.id === ISSUE ? { ...row, number: 0 } : row)),
        });
      });
      const { user } = setup({ store });
      await open(user);
      expect(titles().join(' ')).not.toContain('Move to project');
    });
  });
});
