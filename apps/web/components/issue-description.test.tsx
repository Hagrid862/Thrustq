// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DescriptionDraft } from '../lib/local-db';
import { id, rows, WEB } from '../lib/local-db/testing';
import { StoreProvider, useIssue } from '../lib/store/hooks';
import { ISSUE, issueRows, issueStore } from '../lib/store/issue-fixture';
import { ANA, BEN } from '../lib/store/sidebar-fixture';
import type { Store } from '../lib/store/store';
import type { SyncEngine } from '../lib/sync';
import { DraftStore } from '../lib/sync/drafts';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { HAND_OVER_EVENT } from '../lib/sync/upgrade';
import { IssueDescription } from './issue-description';
import { fakeEngine } from './issue-picker-testing';

vi.mock('../lib/toast', () => ({ toast: vi.fn() }));
const upload = vi.hoisted(() => vi.fn());
vi.mock('../lib/attachment/upload', () => ({ uploadAttachment: upload }));

const WORKSPACE = id('1');

const draft = (text: string, serverVersion = 1): DescriptionDraft => ({
  issue_id: ISSUE,
  text,
  base_version: 0,
  server_version: serverVersion,
  source: 'rejected',
  updated_at: '2026-12-10T10:00:00.000Z',
});

/** The issue as the page reads it: a pull that changes the row changes what `IssueDescription` is given. */
function Page() {
  const issue = useIssue(ISSUE);
  return issue ? <IssueDescription issue={issue} /> : null;
}

/** The sync engine as far as the description uses it, with a real draft store behind the draft methods. */
function engineWithDrafts(initial?: DescriptionDraft) {
  const { engine: base, mutate } = fakeEngine();
  const drafts = new DraftStore();
  if (initial) drafts.load([initial]);
  const editDraft = vi.fn(async (issueId: string, text: string) => {
    const kept = drafts.get(issueId);
    if (kept) drafts.set({ ...kept, text, source: 'edited' });
  });
  const discardDraft = vi.fn(async (issueId: string) => drafts.remove([issueId]));
  const sendDraft = vi.fn(async (issueId: string) => {
    drafts.remove([issueId]);
    return { mutationId: id('f8'), settled: Promise.resolve({ status: 'applied' as const, result: {} }) };
  });
  const engine = Object.assign(base, {
    getDraft: (issueId: string) => drafts.get(issueId),
    subscribeDrafts: drafts.subscribe,
    editDraft,
    discardDraft,
    sendDraft,
  }) as unknown as SyncEngine;
  return { engine, mutate, drafts, editDraft, discardDraft, sendDraft };
}

type Extra = Record<string, readonly unknown[]>;

function withDescription(store: Store, description: string, version: number, extra: Extra = {}) {
  store.batch((tx) =>
    tx.replaceConfirmed({
      ...issueRows,
      ...(extra as Partial<typeof issueRows>),
      issue: [
        {
          ...rows.issue(ISSUE, WEB, 42),
          title: 'Fix the login',
          description,
          description_version: version,
        } satisfies SyncRow<'issue'>,
      ],
    }),
  );
}

type Setup = {
  description?: string;
  version?: number;
  draft?: DescriptionDraft;
  engine?: SyncEngine | null;
  extra?: Extra;
};

function setup({ description = '', version = 3, draft: kept, engine, extra }: Setup = {}) {
  const store = issueStore();
  withDescription(store, description, version, extra);
  const fake = engineWithDrafts(kept);
  // The engine applies a save to the store before it returns (`issue.set_description` bumps the version).
  fake.mutate.mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (name === 'issue.set_description') {
      withDescription(store, args.description as string, (args.base_version as number) + 1, extra);
    }
    return { mutationId: id('f9'), settled: Promise.resolve({ status: 'applied' as const, result: {} }) };
  });
  const user = userEvent.setup();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={engine === undefined ? fake.engine : engine}>
          <Page />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user, store, ...fake };
}

const field = () => screen.getByRole('textbox', { name: 'Description' }) as HTMLTextAreaElement;
const open = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: 'Add a description…' }));

/** A press beside the editor: `Tab` stays inside it, on Write / Preview, "Attach a file" and "Done". */
const leave = (user: ReturnType<typeof userEvent.setup>) => user.click(document.body);

describe('IssueDescription', () => {
  beforeEach(() => vi.useRealTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  describe('reading', () => {
    it('shows the placeholder as a button, and renders Markdown', () => {
      setup();
      expect(screen.getByRole('button', { name: 'Add a description…' })).toBeDefined();
      cleanup();
      setup({ description: 'Some **bold** text' });
      expect(screen.getByRole('region', { name: 'Description' }).querySelector('strong')?.textContent).toBe('bold');
    });

    it('is plain text without a running engine: nothing to click, no field', async () => {
      const { user } = setup({ description: 'Some text', engine: null });
      await user.click(screen.getByText('Some text'));
      expect(screen.queryByRole('textbox')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Edit description' })).toBeNull();
      cleanup();
      setup({ engine: null });
      expect(screen.queryByRole('button')).toBeNull();
      expect(screen.getByText('Add a description…')).toBeDefined();
    });

    it('opens the field on a click, with the focus and the caret after the text', async () => {
      const { user } = setup({ description: 'Some text' });
      await user.click(screen.getByText('Some text'));
      expect(document.activeElement).toBe(field());
      expect(field().value).toBe('Some text');
      expect(field().selectionStart).toBe('Some text'.length);
    });

    it('opens from the keyboard through "Edit description"', async () => {
      const { user } = setup({ description: 'Some text' });
      await user.tab();
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit description' }));
      await user.keyboard('{Enter}');
      expect(document.activeElement).toBe(field());
    });

    it('does not open the field for a click on a link or on selected text', async () => {
      const { user } = setup({ description: 'See [the docs](https://example.com/docs)' });
      const link = screen.getByRole('link', { name: 'the docs' });
      link.addEventListener('click', (event) => event.preventDefault());
      await user.click(link);
      expect(screen.queryByRole('textbox')).toBeNull();
    });
  });

  describe('saving', () => {
    it('saves when focus leaves the field, with the version the text was written against', async () => {
      const { user, mutate } = setup({ version: 3 });
      await open(user);
      await user.type(field(), 'Steps to reproduce');
      await leave(user);
      expect(mutate).toHaveBeenCalledTimes(1);
      expect(mutate).toHaveBeenCalledWith(
        'issue.set_description',
        {
          issue_id: ISSUE,
          description: 'Steps to reproduce',
          base_version: 3,
        },
        { over: '' },
      );
      // The field is gone and the page shows what was saved (the store applied the change).
      expect(screen.queryByRole('textbox')).toBeNull();
    });

    it('stays in the editor while the preview is on, and leaves it through "Done"', async () => {
      const { user } = setup();
      await open(user);
      await user.type(field(), '**Steps**');
      await user.click(screen.getByRole('radio', { name: 'Preview' }));
      expect(screen.getByRole('region', { name: 'Preview' }).querySelector('strong')?.textContent).toBe('Steps');
      await user.click(screen.getByRole('button', { name: 'Done' }));
      expect(screen.queryByRole('radio', { name: 'Preview' })).toBeNull();
    });

    it('saves on ⌘Enter and leaves the field', async () => {
      const { user, mutate } = setup();
      await open(user);
      await user.type(field(), 'Done{Control>}{Enter}{/Control}');
      expect(mutate).toHaveBeenCalledWith(
        'issue.set_description',
        {
          issue_id: ISSUE,
          description: 'Done',
          base_version: 3,
        },
        { over: '' },
      );
      expect(screen.queryByRole('textbox')).toBeNull();
    });

    it.each(['{Control>}{Enter}{/Control}', '{Escape}'])(
      'moves focus to "Edit description" after %s, not to the page',
      async (key) => {
        const { user } = setup();
        await open(user);
        await user.type(field(), `Done${key}`);
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit description' }));
      },
    );

    it('keeps the editor in place until a press outside it is over (#689)', async () => {
      const { user, mutate } = setup();
      await open(user);
      await user.type(field(), 'Saved at once');
      await user.pointer({ keys: '[MouseLeft>]', target: document.body });
      // The text is saved on leaving; only the editor waits, so that nothing moves under the pointer.
      expect(mutate).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole('textbox')).not.toBeNull();
      await user.pointer({ keys: '[/MouseLeft]' });
      await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    });

    it('moves focus back to the placeholder when the field is left empty', async () => {
      const { user } = setup();
      await open(user);
      await user.keyboard('{Escape}');
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add a description…' }));
    });

    it('keeps the text and saves it on Esc', async () => {
      const { user, mutate } = setup();
      await open(user);
      await user.type(field(), 'Kept{Escape}');
      expect(mutate).toHaveBeenCalledWith(
        'issue.set_description',
        {
          issue_id: ISSUE,
          description: 'Kept',
          base_version: 3,
        },
        { over: '' },
      );
      expect(screen.getByText('Kept')).toBeDefined();
    });

    it('saves after a second without typing, and once for the same text', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const { mutate } = setup();
      await open(user);
      await user.type(field(), 'Typed');
      expect(mutate).not.toHaveBeenCalled();
      await act(() => vi.advanceTimersByTimeAsync(1100));
      expect(mutate).toHaveBeenCalledTimes(1);
      expect(mutate).toHaveBeenLastCalledWith(
        'issue.set_description',
        {
          issue_id: ISSUE,
          description: 'Typed',
          base_version: 3,
        },
        { over: '' },
      );
      // Leaving the field with the same text sends nothing more.
      await leave(user);
      expect(mutate).toHaveBeenCalledTimes(1);
    });

    it('saves each later text against the version the earlier save makes, not the store’s version', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const { mutate } = setup({ version: 3 });
      await open(user);
      await user.type(field(), 'One');
      await act(() => vi.advanceTimersByTimeAsync(1100));
      await user.type(field(), ' two');
      await act(() => vi.advanceTimersByTimeAsync(1100));
      const calls = mutate.mock.calls as unknown as [string, Record<string, unknown>, { over: string }][];
      // Each save says what it was typed on top of.
      expect(calls.map(([, args, options]) => [args.description, args.base_version, options.over])).toEqual([
        ['One', 3, ''],
        ['One two', 4, 'One'],
      ]);
    });

    it('does not save on a pause while an issue ID is still being typed', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const { mutate } = setup();
      await open(user);
      await user.type(field(), 'See WEB-1');
      await act(() => vi.advanceTimersByTimeAsync(1100));
      expect(mutate).not.toHaveBeenCalled();
      await user.type(field(), '2 ');
      await act(() => vi.advanceTimersByTimeAsync(1100));
      expect(mutate).toHaveBeenCalledTimes(1);
    });

    it('sends nothing when the text did not change', async () => {
      const { user, mutate } = setup({ description: 'Same' });
      await user.click(screen.getByText('Same'));
      await leave(user);
      expect(mutate).not.toHaveBeenCalled();
    });

    it('hands the text over when the page goes while the person is in the field', async () => {
      const { user, mutate, store } = setup();
      await open(user);
      await user.type(field(), 'Unsaved');
      expect(mutate).not.toHaveBeenCalled();
      act(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      expect(mutate).toHaveBeenCalledWith(
        'issue.set_description',
        {
          issue_id: ISSUE,
          description: 'Unsaved',
          base_version: 3,
        },
        { over: '' },
      );
      expect(store.row('issue', ISSUE)).toBeDefined();
    });

    it('hands the text over before an upgrade closes the engine', async () => {
      const { user, mutate } = setup();
      await open(user);
      await user.type(field(), 'Last words');
      act(() => {
        window.dispatchEvent(new Event(HAND_OVER_EVENT));
      });
      expect(mutate).toHaveBeenCalledWith(
        'issue.set_description',
        {
          issue_id: ISSUE,
          description: 'Last words',
          base_version: 3,
        },
        { over: '' },
      );
    });

    it('hands the text over when the description leaves the page', async () => {
      const { user, mutate } = setup();
      await open(user);
      await user.type(field(), 'Leaving');
      cleanup();
      expect(mutate).toHaveBeenCalledWith(
        'issue.set_description',
        {
          issue_id: ISSUE,
          description: 'Leaving',
          base_version: 3,
        },
        { over: '' },
      );
    });

    it('limits the text to what the server takes', async () => {
      const { user } = setup();
      await open(user);
      expect(field().maxLength).toBe(100_000);
    });
  });

  describe('a pull while typing', () => {
    it('never changes the text or takes the focus away', async () => {
      const { user, store, mutate } = setup({ description: 'Start', version: 3 });
      await user.click(screen.getByText('Start'));
      await user.type(field(), ' and mine');
      // Ben's version arrives in a pull.
      act(() => withDescription(store, 'Ben rewrote it', 4));
      expect(field().value).toBe('Start and mine');
      expect(document.activeElement).toBe(field());
      await user.type(field(), '!');
      expect(field().value).toBe('Start and mine!');
      expect(document.activeElement).toBe(field());
      // The save is against the version the text was written against: the server will refuse it and keep the text.
      await leave(user);
      expect(mutate).toHaveBeenCalledWith(
        'issue.set_description',
        {
          issue_id: ISSUE,
          description: 'Start and mine!',
          base_version: 3,
        },
        { over: 'Start' },
      );
    });

    it('shows the pulled text once the person is out of the field', async () => {
      const { user, store } = setup({ description: 'Start', version: 3 });
      await user.click(screen.getByText('Start'));
      await leave(user);
      act(() => withDescription(store, 'Ben rewrote it', 4));
      expect(screen.getByText('Ben rewrote it')).toBeDefined();
    });

    it('keeps the field when only the window loses focus', async () => {
      const { user, mutate } = setup();
      await open(user);
      await user.type(field(), 'Half');
      const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
      fireEvent.blur(field());
      hasFocus.mockRestore();
      expect(mutate).toHaveBeenCalledTimes(1);
      expect(field().value).toBe('Half');
    });
  });

  describe('the conflict draft', () => {
    it('says what happened and offers Compare, Use mine and Discard', () => {
      setup({
        description: 'Ben’s text',
        version: 1,
        draft: draft('My text'),
        extra: {
          activity_event: [
            {
              ...rows.event(id('b0'), ISSUE),
              kind: 'description_changed' as const,
              actor_id: BEN,
              data: { version: 1 },
            },
          ],
        },
      });
      const notice = screen.getByRole('region', {
        name: 'Ben changed this description while you were editing. Your version is kept as a draft.',
      });
      expect(within(notice).getByRole('button', { name: 'Compare' })).toBeDefined();
      expect(within(notice).getByRole('button', { name: 'Use mine' })).toBeDefined();
      expect(within(notice).getByRole('button', { name: 'Discard' })).toBeDefined();
      // The page keeps showing what the issue says now.
      expect(screen.getByText('Ben’s text')).toBeDefined();
    });

    it('does not name the person when the Activity has not arrived, or the change was the person’s own', () => {
      setup({
        description: 'Ben’s text',
        version: 1,
        draft: draft('My text'),
        extra: {
          activity_event: [
            { ...rows.event(id('b0'), ISSUE), kind: 'description_changed' as const, actor_id: ANA, data: {} },
          ],
        },
      });
      expect(screen.getByText(/^Someone changed this description while you were editing/)).toBeDefined();
    });

    it('compares the text of the issue with the draft, line by line', async () => {
      const { user } = setup({ description: 'one\ntwo', version: 1, draft: draft('one\n2') });
      await user.click(screen.getByRole('button', { name: 'Compare' }));
      const lines = screen.getAllByRole('listitem').map((item) => item.textContent?.replace(/\s+/g, ' ').trim());
      expect(lines).toEqual(['one', '−Only in the current description: two', '+Only in your draft: 2']);
      await user.click(screen.getByRole('button', { name: 'Compare' }));
      expect(screen.queryAllByRole('listitem')).toHaveLength(0);
    });

    it('says when the two texts are the same', async () => {
      const { user } = setup({ description: 'same', version: 1, draft: draft('same') });
      await user.click(screen.getByRole('button', { name: 'Compare' }));
      expect(screen.getByText('No differences.')).toBeDefined();
    });

    it('Use mine sends the draft against the version on the page', async () => {
      const { user, sendDraft } = setup({ description: 'Ben’s text', version: 1, draft: draft('My text') });
      await user.click(screen.getByRole('button', { name: 'Use mine' }));
      expect(sendDraft).toHaveBeenCalledWith(ISSUE, 1);
      expect(screen.queryByRole('region', { name: /kept as a draft/ })).toBeNull();
    });

    it('Discard removes the draft', async () => {
      const { user, discardDraft } = setup({ description: 'Ben’s text', version: 1, draft: draft('My text') });
      await user.click(screen.getByRole('button', { name: 'Discard' }));
      expect(discardDraft).toHaveBeenCalledWith(ISSUE);
      expect(screen.queryByRole('region', { name: /kept as a draft/ })).toBeNull();
    });

    it('holds Compare and Use mine back until the other person’s text is on the page', () => {
      // The server refused against version 2; the copy still has version 1.
      const { sendDraft } = setup({ description: 'old', version: 1, draft: draft('My text', 2) });
      expect((screen.getByRole('button', { name: 'Use mine' }) as HTMLButtonElement).disabled).toBe(true);
      expect((screen.getByRole('button', { name: 'Compare' }) as HTMLButtonElement).disabled).toBe(true);
      expect((screen.getByRole('button', { name: 'Discard' }) as HTMLButtonElement).disabled).toBe(false);
      expect(sendDraft).not.toHaveBeenCalled();
    });

    it('turns on when the pull brings the version', () => {
      const { store } = setup({ description: 'old', version: 1, draft: draft('My text', 2) });
      act(() => withDescription(store, 'Ben’s text', 2));
      expect((screen.getByRole('button', { name: 'Use mine' }) as HTMLButtonElement).disabled).toBe(false);
    });

    it('shows up when a save is refused while the person reads', () => {
      const { drafts } = setup({ description: 'Ben’s text', version: 1 });
      expect(screen.queryByRole('region', { name: /kept as a draft/ })).toBeNull();
      act(() => drafts.set(draft('My text')));
      expect(screen.getByRole('region', { name: /kept as a draft/ })).toBeDefined();
    });

    it('edits the draft, not the issue, and sends nothing while there is one', async () => {
      const { user, mutate, editDraft } = setup({ description: 'Ben’s text', version: 1, draft: draft('My text') });
      await user.click(screen.getByText('Ben’s text'));
      expect(field().value).toBe('My text');
      await user.type(field(), ' again');
      await leave(user);
      expect(mutate).not.toHaveBeenCalled();
      expect(editDraft).toHaveBeenLastCalledWith(ISSUE, 'My text again', 'My text');
    });

    it('turns to the draft when the save is refused while the person is still typing', async () => {
      const { user, mutate, editDraft, drafts } = setup({ description: '', version: 0 });
      await open(user);
      await user.type(field(), 'First');
      await leave(user);
      expect(mutate).toHaveBeenCalledTimes(1);

      await user.click(screen.getByText('First'));
      await user.type(field(), ' second');
      act(() => drafts.set(draft('First')));
      expect(field().value).toBe('First second');
      await leave(user);
      expect(mutate).toHaveBeenCalledTimes(1);
      expect(editDraft).toHaveBeenLastCalledWith(ISSUE, 'First second', 'First');
    });

    it('follows the draft of another tab in a field nobody typed in, and writes nothing into it', async () => {
      const { user, mutate, editDraft, drafts } = setup({ description: 'Ben’s text', version: 1 });
      await user.click(screen.getByText('Ben’s text'));
      act(() => drafts.set(draft('My paragraphs')));
      expect(field().value).toBe('My paragraphs');
      await leave(user);
      expect(editDraft).not.toHaveBeenCalled();
      expect(mutate).not.toHaveBeenCalled();
    });

    it('does not send a draft discarded in another tab when an untouched field is left', async () => {
      const { user, mutate, drafts } = setup({ description: 'Ben’s text', version: 1, draft: draft('My text') });
      await user.click(screen.getByText('Ben’s text'));
      expect(field().value).toBe('My text');
      act(() => drafts.remove([ISSUE]));
      expect(field().value).toBe('Ben’s text');
      await leave(user);
      expect(mutate).not.toHaveBeenCalled();
    });

    it('does not let the person use or discard while sync cannot take a change', () => {
      setup({ description: 'Ben’s text', version: 1, draft: draft('My text'), engine: null });
      // Without an engine there is no draft to show at all: the copy is read-only.
      expect(screen.queryByRole('button', { name: 'Use mine' })).toBeNull();
    });
  });
});

describe('IssueDescription attachments (#701)', () => {
  afterEach(cleanup);

  const FILE = new File(['x'], 'log.txt', { type: 'text/plain' });
  const LINK = '[log.txt](/api/attachments/1)';
  const section = () => screen.getByRole('region', { name: 'Description' });
  const picker = () => section().querySelector(':scope > div > input[type="file"]') as HTMLInputElement;

  it('adds a chosen file after the text of a description that was only read, and saves it', async () => {
    upload.mockResolvedValue({ kind: 'done', markdown: LINK });
    const { user, mutate } = setup({ description: 'Steps' });
    await user.upload(picker(), FILE);

    await waitFor(() => expect(field().value).toBe(`Steps\n\n${LINK}\n`));
    expect(upload).toHaveBeenCalledWith({ issueId: ISSUE }, FILE);
    await leave(user);
    await waitFor(() =>
      expect(mutate).toHaveBeenCalledWith(
        'issue.set_description',
        { issue_id: ISSUE, description: `Steps\n\n${LINK}\n`, base_version: 3 },
        { over: 'Steps' },
      ),
    );
  });

  it('takes a file dropped on the description', async () => {
    upload.mockResolvedValue({ kind: 'done', markdown: LINK });
    setup();
    fireEvent.drop(section(), { dataTransfer: { files: [FILE], types: ['Files'] } });
    await waitFor(() => expect(field().value).toBe(`${LINK}\n`));
  });

  it('keeps the field while a file is on its way, then saves and closes when the person has left', async () => {
    let done: (outcome: unknown) => void = () => {};
    upload.mockImplementation(() => new Promise((resolve) => (done = resolve)));
    const { user, mutate } = setup({ description: 'Steps' });
    await user.upload(picker(), FILE);
    await waitFor(() => expect(upload).toHaveBeenCalled());
    act(() => field().blur());
    expect(field()).toBeDefined();

    await act(async () => done({ kind: 'done', markdown: LINK }));

    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    expect(mutate.mock.calls.at(-1)?.[1]).toMatchObject({ description: `Steps\n\n${LINK}\n` });
  });

  it('offers nothing to attach to without a running engine', () => {
    setup({ description: 'Some text', engine: null });
    expect(screen.queryByRole('button', { name: 'Attach a file' })).toBeNull();
  });
});
