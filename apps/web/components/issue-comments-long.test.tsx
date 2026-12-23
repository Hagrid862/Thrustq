// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepForm } from '../lib/kept-forms';
import { id, rows } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueRows } from '../lib/store/issue-fixture';
import { ANA, BEN } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import type { SyncEngine } from '../lib/sync';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import type { SyncStatus } from '../lib/sync/status';
import type { IssueComment } from './issue-comment';
import { FIRST_ROWS, IssueComments, NEWEST_ROWS } from './issue-comments';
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

function setup({ partial = false, queued = [] as SyncRow<'comment'>[], inMain = false } = {}) {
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
  const page = (
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: id('1') }}>
        <SyncEngineProvider value={engine}>
          <IssueComments issue={{ id: ISSUE, project_id: issueRows.issue[0]?.project_id as string }} />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>
  );
  render(inMain ? <main>{page}</main> : page);
  const put = (row: SyncRow<'comment'>) =>
    act(() => {
      store.batch((tx) => tx.putConfirmed('comment', row));
    });
  const remove = (commentId: string) =>
    act(() => {
      store.batch((tx) => tx.deleteConfirmed('comment', commentId));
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
  return { user: userEvent.setup(), report, put, remove, finishLoading };
}

// The rows are found by their text: a query by role over hundreds of rows is slow in jsdom.
const list = () => document.querySelector('section > ul');
const items = () => [...document.querySelectorAll('section > ul > li:not([aria-hidden])')];
const texts = () => items().map((item) => item.querySelector('p')?.textContent);
const all = (count: number) => waitFor(() => expect(items()).toHaveLength(count), { timeout: 5000 });

/**
 * A layout for jsdom, which has none: the rows are 40 px tall (one can be made taller), the room for rows still to come
 * is as tall as it says, the comment box comes after them, and the page scrolls in `main`.
 */
function fakeLayout() {
  const page = { scrolled: 0, taller: new Map<Element, number>() };
  const heightOf = (row: Element) =>
    row.hasAttribute('aria-hidden')
      ? Number.parseFloat((row as HTMLElement).style.height)
      : 40 + (page.taller.get(row) ?? 0);
  const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const rows = [...(list()?.children ?? [])];
    const at = this.getAttribute('aria-label') === 'Add a comment' ? rows.length : rows.indexOf(this);
    if (at < 0) return { top: 0, bottom: 0 } as DOMRect;
    const top = rows.slice(0, at).reduce((sum, row) => sum + heightOf(row), 0) - page.scrolled;
    return { top, bottom: top + (rows[at] ? heightOf(rows[at]) : 40) } as DOMRect;
  });
  Object.defineProperty(document.querySelector('main'), 'scrollTop', {
    get: () => page.scrolled,
    set: (value: number) => {
      page.scrolled = value;
    },
  });
  const topOf = (element: Element) => element.getBoundingClientRect().top;
  /** Scrolls so that the element is `top` px down the window. */
  const scrollTo = (element: Element, top: number) => {
    page.scrolled += topOf(element) - top;
  };
  return { page, topOf, scrollTo, restore: () => spy.mockRestore() };
}

const composerBox = () => screen.getByRole('textbox', { name: 'Add a comment' });

describe('a long thread', () => {
  beforeEach(() => {
    window.localStorage.clear();
    drawn.comments = 0;
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('draws the oldest and the newest rows first and then every row, oldest first, in one list', async () => {
    setup();
    expect(items()).toHaveLength(FIRST_ROWS + NEWEST_ROWS);
    expect(texts().at(0)).toBe('comment number 0');
    expect(texts().at(-1)).toBe(`comment number ${COUNT - 1}`);
    expect(list()?.getAttribute('aria-busy')).toBe('true');

    await all(COUNT);
    expect(list()?.tagName).toBe('UL');
    expect(list()?.getAttribute('aria-busy')).toBeNull();
    expect(texts()).toEqual(Array.from({ length: COUNT }, (_, n) => `comment number ${n}`));
  });

  it('draws only the new comment when one is added, and no row for a change of the sync status', async () => {
    const { put, report } = setup();
    await all(COUNT);

    drawn.comments = 0;
    report({ ...IDLE, state: 'syncing', pending: 1 });
    report(IDLE);
    expect(drawn.comments).toBe(0);

    put(comment(COUNT));
    await all(COUNT + 1);
    expect(drawn.comments).toBe(1);
  });

  it('shows a comment posted while older rows are still arriving', () => {
    const { put } = setup();
    put(comment(COUNT));
    expect(items().length).toBeLessThan(COUNT);
    expect(texts().at(-1)).toBe(`comment number ${COUNT}`);
    // And no row that was in the page left it for that.
    expect(texts()).toContain(`comment number ${COUNT - NEWEST_ROWS}`);
  });

  /** Opens the editor of the comment at `n` and types, and returns a check that nothing of it was made anew. */
  async function editing(user: ReturnType<typeof userEvent.setup>, n: number) {
    const row = screen.getByText(`comment number ${n}`).closest('li') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: 'Edit' }));
    const field = within(row).getByRole('textbox', { name: 'Edit comment' }) as HTMLTextAreaElement;
    await user.type(field, ' and more');
    field.setSelectionRange(3, 7);
    return () => {
      // The very same field: the row was moved, not made anew.
      expect(field.isConnected).toBe(true);
      expect(field.value).toBe(`comment number ${n} and more`);
      expect(document.activeElement).toBe(field);
      expect([field.selectionStart, field.selectionEnd]).toEqual([3, 7]);
    };
  }

  // A comment waiting for the server has the time of this device, and gets the server's: with a clock that is slow or
  // fast, or a long wait offline, it changes places with many rows.
  it('keeps an edit open while another comment moves past it, either way', async () => {
    const { user, put } = setup();
    await all(COUNT);
    put(comment(1000, { created_at: at(15) }));
    const stillOpen = await editing(user, 100);
    // It is between the two places the other comment takes.

    put(comment(1000, { created_at: at(5000) }));
    stillOpen();
    put(comment(1000, { created_at: at(15) }));
    stillOpen();
  });

  it('keeps an edit open while the edited comment itself moves', async () => {
    const { user, put } = setup();
    await all(COUNT);
    const stillOpen = await editing(user, 98);

    for (const minute of [5000, 15, 2005, 0, 981]) {
      put(comment(98, { created_at: at(minute) }));
      stillOpen();
    }
  });

  it('keeps an edit open while rows come and go above it', async () => {
    const { user, put, remove } = setup();
    await all(COUNT);
    const stillOpen = await editing(user, 98);

    for (let n = 0; n < 60; n++) put(comment(1000 + n, { created_at: at(15) }));
    stillOpen();
    for (let n = 0; n < 40; n++) remove(comment(n).id);
    stillOpen();
  }, 30_000);

  it('keeps every open edit through any reordering and arrival of rows', async () => {
    const { user, put, remove } = setup();
    await all(COUNT);
    await editing(user, 302);
    const first = screen.getByDisplayValue('comment number 302 and more');
    await user.click(
      within(screen.getByText('comment number 52').closest('li') as HTMLElement).getByRole('button', { name: 'Edit' }),
    );
    await user.keyboard(' too');
    const second = screen.getByDisplayValue('comment number 52 too');

    let seed = 7;
    const random = (below: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % below;
    };
    const anywhere = () => at(random(COUNT * 10));
    let added = 1000;
    for (let step = 0; step < 60; step++) {
      const kind = random(4);
      // The two being edited move more than the rest.
      if (kind === 0) put(comment(52, { created_at: anywhere() }));
      else if (kind === 1) put(comment(302, { created_at: anywhere() }));
      else if (kind === 2) {
        const n = random(COUNT);
        if (n !== 52 && n !== 302) put(comment(n, { created_at: anywhere() }));
      } else {
        for (let i = 0; i < 1 + random(8); i++) put(comment(added++, { created_at: anywhere() }));
        remove(comment(added - 1).id);
      }
      expect(first.isConnected && second.isConnected).toBe(true);
      expect(screen.getByDisplayValue('comment number 302 and more')).toBe(first);
      expect(screen.getByDisplayValue('comment number 52 too')).toBe(second);
      expect(document.activeElement).toBe(second);
    }
  }, 30_000);

  it('keeps the comment box where it is while the rows arrive', async () => {
    setup({ inMain: true });
    const layout = fakeLayout();
    // The person goes to the bottom before the rest of the rows is in.
    layout.scrollTo(composerBox(), 500);

    await all(COUNT);
    expect(layout.topOf(composerBox())).toBe(500);
    layout.restore();
  });

  it('keeps the row being read where it is while the rows arrive, with the comment box off screen', async () => {
    setup({ inMain: true });
    const layout = fakeLayout();
    const read = items().at(-30) as Element;
    layout.scrollTo(read, 100);
    expect(layout.topOf(composerBox())).toBeGreaterThan(window.innerHeight);

    await all(COUNT);
    expect(layout.topOf(read)).toBe(100);
    layout.restore();
  });

  it('stays as far from the newest rows when the person scrolls to where no row is yet', async () => {
    setup({ inMain: true });
    const layout = fakeLayout();
    const newest = items().at(-NEWEST_ROWS) as Element;
    // Above the newest rows, in the room for the rows still to come: nothing to read on screen.
    layout.scrollTo(newest, window.innerHeight + 500);
    const reading = () => layout.topOf(newest);

    await all(COUNT);
    // Rows fill the room from the top, and reach the screen. None of them pushes the person away from the newest.
    expect(reading()).toBeGreaterThan(0);
    expect(reading()).toBeLessThanOrEqual(window.innerHeight + 500);
    layout.restore();
  });

  it('does not move a comment back up after the person has opened its editor while rows arrive', () => {
    vi.useFakeTimers();
    setup({ inMain: true });
    const layout = fakeLayout();
    layout.scrollTo(composerBox(), 500);
    // One timer at a time: a clock the page keeps running never runs out.
    const step = () => {
      const before = items().length;
      while (items().length === before) act(() => void vi.advanceTimersToNextTimer());
    };
    step();
    // A press on "Edit" of the last comment, long enough for a step to come before the button is let go of. Then the
    // editor opens: the comment grows, and pushes the comment box down.
    const last = items().at(-1) as Element;
    fireEvent.pointerDown(last);
    step();
    fireEvent.click(last);
    layout.page.taller.set(last, 162);
    const top = layout.topOf(last);

    while (items().length < COUNT) step();
    act(() => void vi.advanceTimersToNextTimer());
    expect(layout.topOf(last)).toBe(top);
    layout.restore();
  });

  it('keeps an edit open in one of the newest rows while the older ones arrive', async () => {
    const { user, put } = setup();
    const row = items().at(-2) as HTMLElement;
    await user.click(within(row).getByRole('button', { name: 'Edit' }));
    const field = within(row).getByRole('textbox', { name: 'Edit comment' });
    // Pushed out of the newest by rows after it.
    for (let n = 0; n < NEWEST_ROWS + 5; n++) put(comment(1000 + n, { created_at: at(9000 + n) }));
    await all(COUNT + NEWEST_ROWS + 5);
    expect(field.isConnected).toBe(true);
  });

  it('draws every row at once when an edit is coming back after a reload, so that it takes focus at once', () => {
    keepForm({ userId: ANA, workspaceId: id('1') }, `comment:${comment(200).id}`, { body: 'half written' });
    setup();
    expect(items()).toHaveLength(COUNT);
    const field = screen.getByDisplayValue('half written');
    expect(document.activeElement).toBe(field);
  });

  it('draws in steps when the only edit coming back is of a comment that is not in this thread', () => {
    keepForm({ userId: ANA, workspaceId: id('1') }, `comment:${id('dead')}`, { body: 'left behind' });
    setup();
    expect(items()).toHaveLength(FIRST_ROWS + NEWEST_ROWS);
  });

  it('draws in steps once the copy is read, when the page opened before that', async () => {
    const { finishLoading } = setup({ partial: true, queued: [comment(COUNT)] });
    expect(items()).toHaveLength(0);

    finishLoading();
    expect(items()).toHaveLength(FIRST_ROWS + NEWEST_ROWS);
    await all(COUNT + 1);
  });
});
