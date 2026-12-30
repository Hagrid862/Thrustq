/** Shared by the issue pickers' tests (#103): a fixture store, a fake engine and the opening keys. Only tests import it. */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { expect, vi } from 'vitest';
import { id } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueStore } from '../lib/store/issue-fixture';
import { ANA } from '../lib/store/sidebar-fixture';
import type { Store } from '../lib/store/store';
import type { MutationOutcome, SyncEngine } from '../lib/sync';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import type { SyncStatus } from '../lib/sync/status';

export const IDLE: SyncStatus = { state: 'idle', pending: 0, stopped: null, hasCopy: true };
export const OFFLINE: SyncStatus = { ...IDLE, state: 'offline' };

type Answer = MutationOutcome | ((name: string, args: Record<string, unknown>) => MutationOutcome);

/** An engine that answers every mutation with `answer`; only what the pickers read: `mutate` and the status. */
export function fakeEngine(answer: Answer = { status: 'applied', result: {} }, status: SyncStatus = IDLE) {
  const mutate = vi.fn(async (name: string, args: Record<string, unknown>) => ({
    mutationId: id('f9'),
    settled: Promise.resolve(typeof answer === 'function' ? answer(name, args) : answer),
  }));
  const engine = {
    mutate,
    subscribeStatus: () => () => {},
    getStatus: () => status,
    // Nothing waits anywhere: a comment that is not in the thread is gone.
    watchComment: vi.fn((_commentId: string, change: (hold: string) => void) => {
      queueMicrotask(() => change('gone'));
      return () => {};
    }),
    getDraft: () => undefined,
    subscribeDrafts: () => () => {},
    editDraft: vi.fn(async () => {}),
    discardDraft: vi.fn(async () => {}),
    sendDraft: vi.fn(async () => null),
  } as unknown as SyncEngine;
  return { engine, mutate };
}

export function renderPicker(
  picker: (issueId: string) => ReactElement,
  {
    store = issueStore(),
    userId = ANA,
    issueId = ISSUE,
    engine = fakeEngine().engine as SyncEngine | null,
  }: { store?: Store; userId?: string; issueId?: string; engine?: SyncEngine | null } = {},
) {
  const user = userEvent.setup();
  const workspaceId = id('1');
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId, workspaceId }}>
        <SyncEngineProvider value={engine}>{picker(issueId)}</SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user, store };
}

/** Tab to the trigger (the first focusable element), press Enter and wait until focus is in the filter. */
export async function openWithKeyboard(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.tab();
  expectFocused(name);
  await user.keyboard('{Enter}');
  await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('combobox'));
}

function expectFocused(name: string) {
  if (document.activeElement !== screen.getByRole('button', { name })) {
    throw new Error(`Focus is not on the "${name}" button`);
  }
}

/** The visible words of each option, without its icon, avatar initials and keycap (all `aria-hidden`). */
export const optionTexts = (list: HTMLElement) =>
  within(list)
    .queryAllByRole('option')
    .map((option) => {
      const copy = option.cloneNode(true) as HTMLElement;
      for (const hidden of copy.querySelectorAll('[aria-hidden]')) hidden.remove();
      return copy.textContent;
    });
