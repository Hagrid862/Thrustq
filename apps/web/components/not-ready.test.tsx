// @vitest-environment jsdom
/**
 * The comment box, the title and the description before the session is confirmed (#659): they take no text
 * (sync-protocol.md, decision 34), and say so to whoever tries to use them.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAnnouncements, resetAnnouncements } from '../lib/announce';
import { id, rows, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueRows, issueStore } from '../lib/store/issue-fixture';
import { ANA } from '../lib/store/sidebar-fixture';
import type { SyncEngine } from '../lib/sync';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import type { SyncStopReason } from '../lib/sync/status';
import { NOT_READY_OFFLINE_TEXT, NOT_READY_TEXT, STOPPED_FIELD_TEXT, TYPE_AGAIN_TEXT } from '../lib/sync/use-not-ready';
import { CommentComposer } from './comment-composer';
import { IssueDescription } from './issue-description';
import { fakeEngine, IDLE } from './issue-picker-testing';
import { IssueTitle } from './issue-title';

vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

const issue = (description: string) => ({ id: ISSUE, description, description_version: 1 });

/** The fields as the issue page has them, first without an engine: the session is not confirmed yet. */
function setup({ description = '', archived = false } = {}) {
  const store = issueStore();
  store.batch((tx) =>
    tx.replaceConfirmed({
      ...issueRows,
      project: issueRows.project.map((row) => (archived ? { ...row, archived_at: '2026-12-01T00:00:00.000Z' } : row)),
      issue: [{ ...rows.issue(ISSUE, WEB, 42), title: 'Old name', description } satisfies SyncRow<'issue'>],
    }),
  );
  const fake = fakeEngine();
  const tree = (engine: SyncEngine | null) => (
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: id('1') }}>
        <SyncEngineProvider value={engine}>
          <IssueTitle issueId={ISSUE} title="Old name" />
          <IssueDescription issue={issue(description)} />
          <CommentComposer issueId={ISSUE} archived={archived} />
          <button type="button">Elsewhere</button>
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>
  );
  const view = render(tree(null));
  const stop = (stopped: SyncStopReason) =>
    act(() => view.rerender(tree(fakeEngine(undefined, { ...IDLE, state: 'error', stopped }).engine)));
  return { user: userEvent.setup(), confirm: () => act(() => view.rerender(tree(fake.engine))), stop, ...fake };
}

const field = (name: string) => screen.getByRole('textbox', { name }) as HTMLTextAreaElement;
const elsewhere = () => screen.getByRole('button', { name: 'Elsewhere' });
const lines = () =>
  [NOT_READY_TEXT, NOT_READY_OFFLINE_TEXT, TYPE_AGAIN_TEXT, STOPPED_FIELD_TEXT].flatMap((text) =>
    screen.queryAllByText(text),
  );
const line = () => lines().map((element) => element.textContent);

describe('a field before the session is confirmed', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetAnnouncements();
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('says nothing until someone tries to use it', () => {
    setup();
    expect(line()).toEqual([]);
    expect(getAnnouncements()).toEqual([]);
  });

  for (const name of ['Title', 'Add a comment']) {
    describe(name, () => {
      it('says that it is not ready while the person is in it, and keeps its text', async () => {
        const { user } = setup();
        const before = field(name).value;
        await user.click(field(name));
        expect(line()).toEqual([NOT_READY_TEXT]);
        expect(getAnnouncements().map((entry) => entry.text)).toEqual([NOT_READY_TEXT]);
        expect(field(name).readOnly).toBe(true);
        expect(field(name).value).toBe(before);
        await user.click(elsewhere());
        expect(line()).toEqual([]);
      });

      it('says nothing once ready, when nothing was typed', async () => {
        const { user, confirm } = setup();
        await user.click(field(name));
        await user.keyboard('{Control>}a{/Control}{ArrowLeft}');
        confirm();
        expect(line()).toEqual([]);
      });

      it('asks for text that came too early to be typed again, until it is', async () => {
        const { user, confirm } = setup();
        await user.click(field(name));
        await user.keyboard('x');
        confirm();
        expect(line()).toEqual([TYPE_AGAIN_TEXT]);
        await user.keyboard('y');
        expect(line()).toEqual([]);
        expect(field(name).value).toContain('y');
      });

      it('counts a paste as text that came too early', async () => {
        const { user, confirm } = setup();
        await user.click(field(name));
        await user.paste('pasted');
        confirm();
        expect(line()).toEqual([TYPE_AGAIN_TEXT]);
      });

      it('asks for it also when the person had gone on before the field was ready', async () => {
        const { user, confirm } = setup();
        await user.click(field(name));
        await user.keyboard('x');
        await user.click(elsewhere());
        expect(line()).toEqual([]);
        confirm();
        expect(line()).toEqual([TYPE_AGAIN_TEXT]);
        await user.click(field(name));
        await user.click(elsewhere());
        expect(line()).toEqual([]);
      });

      it('takes new text that names no key, as from a phone keyboard, as typed again', async () => {
        const { user, confirm } = setup();
        await user.click(field(name));
        await user.keyboard('x');
        confirm();
        fireEvent.change(field(name), { target: { value: 'From a phone' } });
        expect(line()).toEqual([]);
      });

      it('counts a character typed with AltGr', async () => {
        const { user, confirm } = setup();
        await user.click(field(name));
        fireEvent.keyDown(field(name), { key: '@', ctrlKey: true, altKey: true, modifierAltGraph: true });
        confirm();
        expect(line()).toEqual([TYPE_AGAIN_TEXT]);
      });
    });
  }

  it('says that it needs a connection while offline', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    const { user } = setup();
    await user.click(field('Add a comment'));
    expect(line()).toEqual([NOT_READY_OFFLINE_TEXT]);
  });

  it('answers a click on an empty description, which has nothing to focus', async () => {
    const { user, confirm } = setup();
    expect(screen.queryByRole('button', { name: 'Add a description…' })).toBeNull();
    await user.click(screen.getByText('Add a description…'));
    expect(line()).toEqual([NOT_READY_TEXT]);
    confirm();
    expect(line()).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Add a description…' }));
    expect(field('Description').readOnly).toBe(false);
  });

  it('names the field that asks for text again to a screen reader', async () => {
    const { user, confirm } = setup();
    await user.click(field('Title'));
    await user.keyboard('x');
    await user.click(field('Add a comment'));
    await user.keyboard('x');
    confirm();
    expect(getAnnouncements().map((entry) => entry.text)).toEqual(
      expect.arrayContaining([`Title: ${TYPE_AGAIN_TEXT}`, `Comment: ${TYPE_AGAIN_TEXT}`]),
    );
  });

  it('keeps the line of a description while focus moves inside it, and takes it away when focus leaves', async () => {
    const { user } = setup({ description: '```\nnpm start\n```' });
    await user.click(await screen.findByText('npm start'));
    expect(line()).toEqual([NOT_READY_TEXT]);
    await user.click(field('Title'));
    expect(line()).toEqual([NOT_READY_TEXT]);
    await user.click(elsewhere());
    expect(line()).toEqual([]);
  });

  it('answers a click on a written description', async () => {
    const { user } = setup({ description: 'Some text' });
    await user.click(screen.getByText('Some text'));
    expect(line()).toEqual([NOT_READY_TEXT]);
    expect(screen.queryByRole('textbox', { name: 'Description' })).toBeNull();
  });

  for (const [kind, description, text] of [
    ['an empty', '', 'Add a description…'],
    ['a written', 'Some text', 'Some text'],
  ] as const) {
    it(`takes the line of ${kind} description away when the person goes on`, async () => {
      const { user } = setup({ description });
      await user.click(screen.getByText(text));
      await user.click(field('Title'));
      expect(line()).toEqual([NOT_READY_TEXT]);
      await user.click(elsewhere());
      expect(line()).toEqual([]);
    });
  }

  it('is not said of a field of an archived project, which stays read-only', async () => {
    const { user } = setup({ archived: true });
    await user.click(field('Title'));
    await user.keyboard('x');
    await user.click(screen.getByText('Add a description…'));
    expect(line()).toEqual([]);
  });
});

describe('a field once sync has stopped for good', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetAnnouncements();
  });
  afterEach(cleanup);

  for (const reason of ['client_error', 'upgrade_required'] as const) {
    it(`says to reload while the person is in the title or the comment box (${reason})`, async () => {
      const { user, stop } = setup();
      stop(reason);
      expect(line()).toEqual([]);
      for (const name of ['Title', 'Add a comment']) {
        await user.click(field(name));
        expect(line()).toEqual([STOPPED_FIELD_TEXT]);
        expect(field(name).readOnly).toBe(true);
        await user.click(elsewhere());
        expect(line()).toEqual([]);
      }
    });
  }

  for (const [kind, description, text] of [
    ['an empty', '', 'Add a description…'],
    ['a written', 'Some text', 'Some text'],
  ] as const) {
    it(`answers a click on ${kind} description`, async () => {
      const { user, stop } = setup({ description });
      stop('client_error');
      await user.click(screen.getByText(text));
      expect(line()).toEqual([STOPPED_FIELD_TEXT]);
      expect(screen.queryByRole('textbox', { name: 'Description' })).toBeNull();
      await user.click(elsewhere());
      expect(line()).toEqual([]);
    });
  }

  it('does not talk over the shell when sync stops with the person in the field', async () => {
    const { user, confirm, stop } = setup();
    confirm();
    await user.click(field('Title'));
    stop('client_error');
    expect(line()).toEqual([STOPPED_FIELD_TEXT]);
    expect(getAnnouncements()).toEqual([]);
    await user.click(elsewhere());
    await user.click(field('Title'));
    expect(getAnnouncements().map((entry) => entry.text)).toEqual([STOPPED_FIELD_TEXT]);
  });

  it('says why a description that was open turned read-only', async () => {
    const { user, confirm, stop } = setup({ description: 'Some text' });
    confirm();
    await user.click(screen.getByText('Some text'));
    expect(line()).toEqual([]);
    stop('client_error');
    expect(field('Description').readOnly).toBe(true);
    expect(line()).toEqual([STOPPED_FIELD_TEXT]);
    await user.click(elsewhere());
    expect(line()).toEqual([]);
  });

  it('says nothing about a stop that takes the person on by itself', async () => {
    const { user, stop } = setup();
    stop('unauthorized');
    await user.click(field('Title'));
    expect(line()).toEqual([]);
  });
});
