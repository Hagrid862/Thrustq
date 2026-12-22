// @vitest-environment jsdom
/**
 * An archived project is read-only (#586): its issues stay in team lists, boards and search, and nothing there offers a
 * change the server would refuse.
 */
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ARCHIVED_TEXT } from '../lib/issue/use-archived';
import { useFreshIndexedDb } from '../lib/local-db/testing';
import { SECURITY, TEAM } from '../lib/store/sidebar-fixture';
import type { Store } from '../lib/store/store';
import { setViewportWidth } from '../lib/testing/viewport';
import { clearToasts, getToasts } from '../lib/toast';
import { clearSelectionMemory } from '../lib/use-selection';
import { closeEngines, issue, issueId, openBulk } from './bulk-testing';
import { IssueBoard } from './issue-board';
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
    expect(getToasts()).toEqual([]);
  });
});

describe('an archived project’s issue elsewhere', () => {
  it('is not picked up on the board', async () => {
    const { user } = await open(<IssueBoard scope={{ projectId: SECURITY }} workspace="acme" />);
    await user.keyboard('j ');
    expect(document.querySelector('[data-keyboard-drag-status]')?.textContent).toBe('');
  });

  it('is read-only in the issue view', async () => {
    await open(<IssueView workspace="acme" issueRef="SEC-2" />);
    expect((screen.getByRole('textbox', { name: 'Title' }) as HTMLTextAreaElement).readOnly).toBe(true);
    expect((screen.getByRole('button', { name: 'Status: Todo' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText('Due date') as HTMLInputElement).disabled).toBe(true);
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
