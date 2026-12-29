// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAnnouncements, resetAnnouncements } from '../lib/announce';
import { id, rows } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueRows } from '../lib/store/issue-fixture';
import { ANA, BEN } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import type { SyncEngine } from '../lib/sync';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { commandTitles } from '../lib/testing/command-menu';
import { CommandMenuProvider } from './command-menu-provider';
import { IssueCommands } from './issue-commands';
import { fakeEngine, OFFLINE } from './issue-picker-testing';

// The "⋯" menu and `⌘K` can leave the page (deleting and duplicating an issue), so they ask for the router.
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

// #442: "Subscribe" and "Unsubscribe" in `⌘K`, whichever the state is not. WEB-42 was created by Ana and is assigned to Ben.

const CAL = id('a3');
const calls = (mutate: ReturnType<typeof fakeEngine>['mutate']) =>
  mutate.mock.calls.map(([name, args]) => [name, args]);

function setup({
  userId = ANA,
  extra = {},
  engine,
  status,
}: {
  userId?: string;
  extra?: Partial<{ issue_subscription: SyncRow<'issue_subscription'>[]; comment: SyncRow<'comment'>[] }>;
  engine?: SyncEngine | null;
  status?: Parameters<typeof fakeEngine>[1];
} = {}) {
  const fake = fakeEngine(undefined, status);
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ ...issueRows, ...extra });
    tx.setStatus('ready');
  });
  const user = userEvent.setup();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId, workspaceId: id('1') }}>
        <SyncEngineProvider value={engine === undefined ? fake.engine : engine}>
          <CommandMenuProvider>
            <IssueCommands issueId={ISSUE} workspace="acme" />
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

describe('Subscribe and Unsubscribe in the command menu (#442)', () => {
  afterEach(() => {
    cleanup();
    resetAnnouncements();
  });

  it('offers Unsubscribe to the person who made the issue, and unsubscribes with a spoken answer', async () => {
    const { user, mutate } = setup();
    await open(user);
    expect(titles()).toContain('WEB-42 Unsubscribe');
    expect(titles()).not.toContain('WEB-42 Subscribe');
    await user.keyboard('unsubscribe{Enter}');
    expect(calls(mutate)).toEqual([['issue.unsubscribe', { issue_id: ISSUE }]]);
    await waitFor(() => expect(said()).toContain('Unsubscribed from WEB-42'));
  });

  it('offers Subscribe to a person with no tie to the issue, and subscribes', async () => {
    const { user, mutate } = setup({ userId: CAL });
    await open(user);
    expect(titles()).toContain('WEB-42 Subscribe');
    await user.keyboard('subscribe{Enter}');
    expect(calls(mutate)).toEqual([['issue.subscribe', { issue_id: ISSUE }]]);
    await waitFor(() => expect(said()).toContain('Subscribed to WEB-42'));
  });

  it('follows the assignee and the commenter rules, and a manual unsubscribe wins over them', async () => {
    // Ben is the assignee: subscribed without a row.
    {
      const { user } = setup({ userId: BEN });
      await open(user);
      expect(titles()).toContain('WEB-42 Unsubscribe');
      cleanup();
    }
    // Cal wrote a comment on it: subscribed too.
    {
      const comment = { ...rows.comment(id('c9'), ISSUE), author_id: CAL };
      const { user } = setup({ userId: CAL, extra: { comment: [comment] } });
      await open(user);
      expect(titles()).toContain('WEB-42 Unsubscribe');
      cleanup();
    }
    // Ben unsubscribed by hand: the row says no, whatever the assignment says.
    {
      const row = { ...rows.subscription(id('b9'), ISSUE, false), user_id: BEN };
      const { user } = setup({ userId: BEN, extra: { issue_subscription: [row] } });
      await open(user);
      expect(titles()).toContain('WEB-42 Subscribe');
    }
  });

  it('finds the command only by the start of its title, so a word of an issue title never runs it', async () => {
    const { user, mutate } = setup();
    await open(user);
    await user.keyboard('unsub');
    expect(titles()).toEqual(['WEB-42 Unsubscribe']);
    await user.keyboard('{Control>}a{/Control}{Backspace}from');
    expect(screen.queryAllByRole('option').map((option) => option.textContent)).not.toContain('WEB-42 Unsubscribe');
    await user.keyboard('{Enter}');
    expect(mutate).not.toHaveBeenCalled();
  });

  it('works offline (the change queues) but is not listed while sync is stopped', async () => {
    const offline = setup({ status: OFFLINE });
    await open(offline.user);
    expect(titles()).toContain('WEB-42 Unsubscribe');
    cleanup();
    const { user } = setup({ engine: null });
    await open(user);
    // Only what reads the local copy is listed then: the copy commands.
    expect(titles()).toEqual([
      'WEB-42 Copy issue ID',
      'WEB-42 Copy link',
      'WEB-42 Copy git branch name',
      'WEB-42 Copy as Markdown',
      'WEB-42 Copy prompt',
    ]);
  });
});
