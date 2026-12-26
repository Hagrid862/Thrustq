// @vitest-environment jsdom
/**
 * An archived project is read-only (#586): its issues stay in team lists, boards and search, and nothing there offers a
 * change the server would refuse.
 */
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ARCHIVED_TEXT, skippedText } from '../lib/issue/archived';
import { id, useFreshIndexedDb, WORKSPACE } from '../lib/local-db/testing';
import { SECURITY, TEAM } from '../lib/store/sidebar-fixture';
import type { Store } from '../lib/store/store';
import { setViewportWidth } from '../lib/testing/viewport';
import { clearToasts, getToasts } from '../lib/toast';
import { clearSelectionMemory } from '../lib/use-selection';
import { closeEngines, issue, issueId, openBulk } from './bulk-testing';
import { IssueBoard } from './issue-board';
import { IssueDescriptionConflict } from './issue-description-conflict';
import { IssueList } from './issue-list';
import { IssueView } from './issue-view';

vi.mock('next/navigation', () => ({
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/acme',
}));
vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => ({ open: vi.fn() }) }));

/** Task 1 is in Web's Triage, Task 2 in Security, which is then archived. */
async function open(screenUnderTest: Parameters<typeof openBulk>[1]) {
  const opened = await openBulk([issue(1), issue(2, { project_id: SECURITY })], screenUnderTest);
  archive(opened.store);
  return opened;
}

function archive(store: Store) {
  const security = store.row('project', SECURITY);
  if (!security) throw new Error('The fixture has no Security project');
  act(() => store.batch((tx) => tx.putConfirmed('project', { ...security, archived_at: '2026-12-10T00:00:00.000Z' })));
}

const list = <IssueList scope={{ teamId: TEAM }} workspace="acme" />;
const row = (key: string) => screen.getByRole('group', { name: new RegExp(`^${key}: `) });
const statusCell = (key: string) => within(row(key)).getByRole('button', { name: 'Status: Todo' }) as HTMLButtonElement;

beforeEach(() => {
  useFreshIndexedDb();
  window.localStorage.clear();
  setViewportWidth(1440);
});
afterEach(() => {
  closeEngines();
  clearSelectionMemory();
  cleanup();
  clearToasts();
});

describe('an archived project’s issue in the team list', () => {
  it('has cells that can’t be opened, unlike an issue of an open project', async () => {
    await open(list);
    expect(statusCell('SEC-2').disabled).toBe(true);
    expect(statusCell('WEB-1').disabled).toBe(false);
  });

  it.each(['s', 'p', 'a', 'l', 'i'])('says why %s does nothing', async (key) => {
    const { user, server } = await open(list);
    await user.keyboard(`jj${key}`);
    expect(getToasts().map((toast) => toast.text)).toEqual([ARCHIVED_TEXT]);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(server.runs.size).toBe(0);
  });

  it('is left out of a bulk change', async () => {
    const { user, server, store } = await open(list);
    await user.keyboard('jxjxs');
    await screen.findByRole('listbox', { name: 'Change status of 1 issue' });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
    await user.keyboard('done{Enter}');
    await waitFor(() => expect(server.runs.size).toBe(1));
    expect(store.row('issue', issueId(1))?.status).toBe('done');
    expect(store.row('issue', issueId(2))?.status).toBe('todo');
    expect(getToasts().map((toast) => toast.text)).toEqual([skippedText(1)]);
  });
});

describe('an archived project’s issue elsewhere', () => {
  it('has no property picker that opens in the issue view', async () => {
    const { store } = await open(<IssueView workspace="acme" issueRef="SEC-2" />);
    const cycleId = id('c1');
    act(() =>
      store.batch((tx) => {
        tx.putConfirmed('cycle', {
          id: cycleId,
          workspace_id: WORKSPACE,
          team_id: TEAM,
          number: 1,
          name: null,
          starts_on: '2026-12-01',
          ends_on: '2026-12-14',
          description: '',
          created_at: '2026-12-01T00:00:00.000Z',
        });
        const stored = store.row('issue', issueId(2));
        if (stored) tx.putConfirmed('issue', { ...stored, cycle_id: cycleId });
      }),
    );
    for (const name of [/^Priority:/, /^Assignee:/, /^Labels:/, /^Cycle:/]) {
      expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled, String(name)).toBe(true);
    }
  });

  it('can still lose a description draft, which is only on this device', async () => {
    const draft = {
      issue_id: issueId(2),
      text: 'Mine',
      base_version: 1,
      server_version: 1,
      source: 'rejected' as const,
      updated_at: '2026-12-10T00:00:00.000Z',
    };
    const conflict = (
      <IssueDescriptionConflict
        issueId={issueId(2)}
        current="Theirs"
        currentVersion={1}
        draft={draft}
        canEdit={false}
      />
    );
    const { user, engine } = await open(conflict);
    const discard = vi.spyOn(engine, 'discardDraft');
    expect((screen.getByRole('button', { name: 'Use mine' }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    expect(discard).toHaveBeenCalledExactlyOnceWith(issueId(2));
  });

  it('is not picked up on the board', async () => {
    const { user } = await open(<IssueBoard scope={{ projectId: SECURITY }} workspace="acme" />);
    await user.keyboard('j ');
    expect(document.querySelector('[data-keyboard-drag-status]')?.textContent).toBe('');
  });

  it('is read-only in the issue view', async () => {
    await open(<IssueView workspace="acme" issueRef="SEC-2" />);
    expect((screen.getByRole('textbox', { name: 'Title' }) as HTMLTextAreaElement).readOnly).toBe(true);
    expect((screen.getByRole('button', { name: 'Status: Todo' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Due date: No due date' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Add a description…' })).toBeNull();
  });

  it('offers no change in the command menu, but still following it', async () => {
    const { user } = await open(<IssueView workspace="acme" issueRef="SEC-2" />);
    await user.keyboard('{Control>}k{/Control}');
    await screen.findByRole('dialog', { name: 'Command menu' });
    const titles = screen.getAllByRole('option').map((option) => option.textContent ?? '');
    expect(titles.filter((title) => /Set |Assign|labels|Move|Mark as|parent/i.test(title))).toEqual([]);
    expect(titles.some((title) => /SEC-2(Uns|S)ubscribe/.test(title))).toBe(true);
  });
});

describe('a project archived while something is already open', () => {
  /** Both projects open at first: Task 2 is in Security, which the test archives midway. */
  const before = (screenUnderTest: Parameters<typeof openBulk>[1]) =>
    openBulk([issue(1), issue(2, { project_id: SECURITY })], screenUnderTest);
  const combobox = () => waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
  const texts = () => getToasts().map((toast) => toast.text);

  it('sends nothing from a picker', async () => {
    const { user, server, store } = await before(list);
    await user.keyboard('jjs');
    await screen.findByRole('listbox');
    await combobox();
    archive(store);
    await user.keyboard('done{Enter}');
    expect(store.row('issue', issueId(2))?.status).toBe('todo');
    expect(server.runs.size).toBe(0);
  });

  it('sends nothing for a title typed before', async () => {
    const { user, server, store } = await before(<IssueView workspace="acme" issueRef="SEC-2" />);
    const field = screen.getByRole('textbox', { name: 'Title' }) as HTMLTextAreaElement;
    await user.type(field, ' again');
    archive(store);
    await user.tab();
    await waitFor(() => expect(texts()).toEqual([ARCHIVED_TEXT]));
    expect(field.value).toBe('Task 2');
    expect(server.runs.size).toBe(0);
  });

  it('sends nothing from a step of the command menu', async () => {
    const { user, server, store } = await before(<IssueView workspace="acme" issueRef="SEC-2" />);
    await user.keyboard('{Control>}k{/Control}');
    await screen.findByRole('dialog', { name: 'Command menu' });
    await combobox();
    await user.keyboard('set status{Enter}');
    archive(store);
    await user.keyboard('done{Enter}');
    expect(store.row('issue', issueId(2))?.status).toBe('todo');
    expect(server.runs.size).toBe(0);
  });

  it('leaves the issue out of a bulk change, and says so', async () => {
    const { user, server, store } = await before(list);
    await user.keyboard('jxjxs');
    await screen.findByRole('listbox', { name: 'Change status of 2 issues' });
    await combobox();
    archive(store);
    await user.keyboard('done{Enter}');
    await waitFor(() => expect(server.runs.size).toBe(1));
    expect(store.row('issue', issueId(1))?.status).toBe('done');
    expect(store.row('issue', issueId(2))?.status).toBe('todo');
    expect(texts()).toEqual([skippedText(1)]);
  });
});

describe('a bulk change from the command menu with an archived issue marked', () => {
  it('says what it left out', async () => {
    const { user, server } = await open(list);
    await user.keyboard('jxjx');
    await user.keyboard('{Control>}k{/Control}');
    await screen.findByRole('dialog', { name: 'Command menu' });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
    await user.keyboard('set status{Enter}');
    await user.keyboard('done{Enter}');
    await waitFor(() => expect(server.runs.size).toBe(1));
    await waitFor(() => expect(getToasts().map((toast) => toast.text)).toEqual([skippedText(1)]));
  });
});
