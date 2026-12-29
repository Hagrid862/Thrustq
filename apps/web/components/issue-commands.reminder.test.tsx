// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetAnnouncements } from '../lib/announce';
import { id, rows } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueRows } from '../lib/store/issue-fixture';
import { ANA } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { commandTitles } from '../lib/testing/command-menu';
import { CommandMenuProvider } from './command-menu-provider';
import { IssueCommands } from './issue-commands';
import { fakeEngine } from './issue-picker-testing';

vi.mock('../lib/toast', () => ({ toast: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

// #704: "Remind me…" and "Remove reminder" on an issue.

const NOW = new Date(2026, 11, 15, 10, 0);

function setup(reminders: SyncRow<'issue_reminder'>[] = []) {
  const fake = fakeEngine();
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ ...issueRows, issue_reminder: reminders });
    tx.setStatus('ready');
  });
  const user = userEvent.setup();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: id('1') }}>
        <SyncEngineProvider value={fake.engine}>
          <CommandMenuProvider>
            <IssueCommands issueId={ISSUE} workspace="acme" />
          </CommandMenuProvider>
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  const calls = () => fake.mutate.mock.calls.map(([name, args]) => [name, args]);
  return { user, calls };
}

const openMenu = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.keyboard('{Control>}k{/Control}');
  await screen.findByRole('dialog', { name: 'Command menu' });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
};
const titles = commandTitles;
const mine = (): SyncRow<'issue_reminder'> => ({
  ...rows.reminder(id('b1'), ISSUE),
  user_id: ANA,
  remind_at: new Date(2026, 11, 18, 9).toISOString(),
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
});
afterEach(() => {
  cleanup();
  resetAnnouncements();
  vi.useRealTimers();
});

describe('issue reminders (#704)', () => {
  it('asks for a time from the command menu and sets the reminder', async () => {
    const { user, calls } = setup();
    await openMenu(user);
    expect(titles()).toContain('WEB-42 Remind me…');
    expect(titles().join()).not.toContain('Remove reminder');
    await user.keyboard('remind{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'Remind me' });
    await user.click(within(dialog).getByRole('button', { name: /In 1 hour/ }));
    expect(calls()).toEqual([
      ['issue.set_reminder', { issue_id: ISSUE, remind_at: new Date(2026, 11, 15, 11).toISOString() }],
    ]);
  });

  it('opens on Shift+H and shows the reminder there is, with a way to remove it', async () => {
    const { user, calls } = setup([mine()]);
    await user.keyboard('{Shift>}h{/Shift}');
    const dialog = await screen.findByRole('dialog', { name: 'Remind me' });
    expect(within(dialog).getByText('Now Dec 18, 09:00')).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Remove reminder' }));
    expect(calls()).toEqual([['issue.set_reminder', { issue_id: ISSUE, remind_at: null }]]);
  });

  it('removes the reminder from the command menu', async () => {
    const { user, calls } = setup([mine()]);
    await openMenu(user);
    await user.keyboard('remove reminder{Enter}');
    expect(calls()).toEqual([['issue.set_reminder', { issue_id: ISSUE, remind_at: null }]]);
  });
});
