// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHUNK_ROWS } from '../lib/issue/thread-chunks';
import { id, rows } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueRows } from '../lib/store/issue-fixture';
import { ANA, BEN } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import type { SyncEngine } from '../lib/sync';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import type { SyncStatus } from '../lib/sync/status';
import type { IssueComment } from './issue-comment';
import { IssueComments } from './issue-comments';
import { fakeEngine, IDLE } from './issue-picker-testing';

// #610: a thread of thousands of rows. All of them end up in the page, and a change draws only what it changed.

const drawn = vi.hoisted(() => ({ comments: 0 }));
vi.mock('./issue-comment', async (load) => {
  const actual = await load<typeof import('./issue-comment')>();
  return {
    IssueComment: (props: ComponentProps<typeof IssueComment>) => {
      drawn.comments++;
      return <actual.IssueComment {...props} />;
    },
  };
});

const COUNT = 420;
const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();

const comment = (n: number, extra: Partial<SyncRow<'comment'>> = {}): SyncRow<'comment'> => ({
  ...rows.comment(id(`c${n.toString(16)}`), ISSUE),
  author_id: n % 2 === 0 ? ANA : BEN,
  body: `comment number ${n}`,
  created_at: at(n * 10),
  ...extra,
});

function setup({ partial = false, queued = [] as SyncRow<'comment'>[] } = {}) {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({
      ...issueRows,
      comment: partial ? queued : Array.from({ length: COUNT }, (_, n) => comment(n)),
    });
    tx.setStatus('ready');
    tx.setPartial(partial);
  });
  let status: SyncStatus = IDLE;
  const listeners = new Set<() => void>();
  const engine = {
    ...fakeEngine().engine,
    getStatus: () => status,
    subscribeStatus: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as SyncEngine;
  const report = (next: SyncStatus) =>
    act(() => {
      status = next;
      for (const listener of listeners) listener();
    });
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: id('1') }}>
        <SyncEngineProvider value={engine}>
          <IssueComments issue={{ id: ISSUE, project_id: issueRows.issue[0]?.project_id as string }} />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  const add = (row: SyncRow<'comment'>) =>
    act(() => {
      store.batch((tx) => tx.putConfirmed('comment', row));
    });
  /** The rest of the copy is read, as `loadStore` puts it in. */
  const finishLoading = () =>
    act(() => {
      store.stage(
        'comment',
        Array.from({ length: COUNT }, (_, n) => comment(n)),
      );
      store.batch((tx) => tx.setPartial(false));
    });
  return { user: userEvent.setup(), report, add, finishLoading };
}

// The rows are found by their text: a query by role over hundreds of rows is slow in jsdom.
const items = () => [...document.querySelectorAll('[role="list"] [role="listitem"]')];
const all = (count: number) => waitFor(() => expect(items()).toHaveLength(count), { timeout: 5000 });

describe('a long thread', () => {
  beforeEach(() => {
    window.localStorage.clear();
    drawn.comments = 0;
  });
  afterEach(cleanup);

  it('draws a screenful first and then every row, oldest first, in one list', async () => {
    setup();
    expect(items().length).toBeLessThan(COUNT);
    expect(document.querySelector('[role="list"]')?.getAttribute('aria-busy')).toBe('true');
    await all(COUNT);
    expect(screen.getAllByRole('list', { hidden: true })[0]?.getAttribute('aria-busy')).toBeNull();
    const texts = items().map((item) => item.querySelector('p')?.textContent);
    expect(texts).toEqual(Array.from({ length: COUNT }, (_, n) => `comment number ${n}`));
  });

  it('draws only the new comment when one is added, and no row for a change of the sync status', async () => {
    const { add, report } = setup();
    await all(COUNT);

    drawn.comments = 0;
    report({ ...IDLE, state: 'syncing', pending: 1 });
    report(IDLE);
    expect(drawn.comments).toBe(0);

    add(comment(COUNT));
    await all(COUNT + 1);
    // The last chunk is gone through again, and only the new row in it has something to draw.
    expect(drawn.comments).toBe(1);
  });

  it('keeps an edit open while older comments arrive above it', async () => {
    const { user, add } = setup();
    await all(COUNT);
    // The second to last row of a chunk: cut by position, two rows above it would move it to the next one.
    const row = items()[98] as HTMLElement;
    await user.click(within(row).getByRole('button', { name: 'Edit' }));
    const field = within(row).getByRole('textbox', { name: 'Edit comment' }) as HTMLTextAreaElement;
    await user.type(field, ' and more');

    add(comment(1000, { created_at: at(15) }));
    add(comment(1001, { created_at: at(16) }));
    await all(COUNT + 2);

    expect(field.isConnected).toBe(true);
    expect(field.value).toBe('comment number 98 and more');
  });

  it('cuts the chunks only once the copy is whole, also with a queued comment there before it', async () => {
    const { finishLoading } = setup({ partial: true, queued: [comment(COUNT)] });
    expect(items()).toHaveLength(0);

    finishLoading();
    expect(items().length).toBeLessThan(COUNT);
    await all(COUNT + 1);
    const chunks = [...(document.querySelector('[role="list"]')?.children ?? [])];
    expect(Math.max(...chunks.map((chunk) => chunk.children.length))).toBe(CHUNK_ROWS);
  });
});
