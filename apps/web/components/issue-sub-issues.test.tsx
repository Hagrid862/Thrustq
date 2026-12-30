// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { id, rows, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueRows } from '../lib/store/issue-fixture';
import { ANA } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import type { SyncEngine } from '../lib/sync';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { CommandMenuProvider } from './command-menu-provider';
import { fakeEngine, OFFLINE } from './issue-picker-testing';
import { IssueView } from './issue-view';

vi.mock('next/navigation', () => ({ useParams: () => ({ workspace: 'acme' }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

const WORKSPACE = id('1');
const CHILD_A = id('d3');
const CHILD_B = id('d4');
const CHILD_C = id('d5');

const child = (childId: string, number: number, fields: Partial<SyncRow<'issue'>> = {}): SyncRow<'issue'> => ({
  ...rows.issue(childId, WEB, number),
  parent_id: ISSUE,
  ...fields,
});

function storeWith(issues: SyncRow<'issue'>[], project?: Partial<SyncRow<'project'>>): Store {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({
      ...issueRows,
      issue: [...issueRows.issue, ...issues],
      project: issueRows.project.map((row) => (row.id === WEB ? { ...row, ...project } : row)),
    });
    tx.setStatus('ready');
  });
  return store;
}

function setup(
  store: Store,
  { issueRef = 'WEB-42', engine, menu = false }: { issueRef?: string; engine?: SyncEngine | null; menu?: boolean } = {},
) {
  const fake = fakeEngine();
  const user = userEvent.setup();
  const view = <IssueView workspace="acme" issueRef={issueRef} />;
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={engine === undefined ? fake.engine : engine}>
          {menu ? <CommandMenuProvider>{view}</CommandMenuProvider> : view}
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user, store, mutate: fake.mutate };
}

const block = () => screen.queryByRole('region', { name: 'Sub-issues' });
const addButton = () => screen.queryByRole('button', { name: 'Add sub-issue' });
const field = () => screen.getByRole('textbox', { name: 'Sub-issue title' }) as HTMLInputElement;

describe('Sub-issues block', () => {
  beforeEach(() => vi.mocked(toast).mockClear());
  afterEach(cleanup);

  it('shows only the small "Add sub-issue" button under the description when there are none', () => {
    setup(storeWith([]));
    expect(addButton()).not.toBeNull();
    expect(screen.queryByRole('heading', { name: 'Sub-issues' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Sub-issues' })?.querySelector('ul')).toBeNull();
  });

  it('keeps the same buttons when the first sub-issue arrives, so focus given back to one is not dropped', () => {
    const { store } = setup(storeWith([]), { menu: true });
    const add = addButton() as HTMLElement;
    const existing = screen.getByRole('button', { name: /Add existing issue/ });
    existing.focus();
    act(() => store.batch((tx) => tx.putConfirmed('issue', child(id('c1'), 61))));
    expect(screen.getByRole('heading', { name: 'Sub-issues' })).toBeDefined();
    expect(screen.getByRole('button', { name: /Add existing issue/ })).toBe(existing);
    expect(addButton()).toBe(add);
    expect(document.activeElement).toBe(existing);
  });

  it('lists the sub-issues as links with their status, ID and title, and the progress as done of total', () => {
    setup(
      storeWith([
        child(CHILD_A, 43, { title: 'Design the form', status: 'done' }),
        child(CHILD_B, 44, { title: 'Wire the form', status: 'in_progress' }),
        child(CHILD_C, 45, { title: 'Ship the form', status: 'todo' }),
      ]),
    );
    const region = block() as HTMLElement;
    expect(within(region).getByRole('heading', { level: 2, name: 'Sub-issues' })).toBeDefined();
    expect(within(region).getByText('1/3')).toBeDefined();
    expect(within(region).getByText('1 of 3 sub-issues done')).toBeDefined();
    const rowLinks = within(region).getAllByRole('link');
    expect(rowLinks.map((link) => link.getAttribute('href'))).toEqual([
      '/acme/issue/WEB-43',
      '/acme/issue/WEB-44',
      '/acme/issue/WEB-45',
    ]);
    const done = within(region).getByRole('link', { name: /WEB-43/ });
    expect(within(done).getByRole('img', { name: 'Done' })).toBeDefined();
    expect(done.textContent).toContain('Design the form');
    expect(addButton()).not.toBeNull();
  });

  it('links an issue the server has not numbered by its UUID and shows WEB-?', () => {
    setup(storeWith([child(CHILD_A, 0, { title: 'Offline one' })]));
    const link = within(block() as HTMLElement).getByRole('link', { name: /WEB-\?/ });
    expect(link.getAttribute('href')).toBe(`/acme/issue/${CHILD_A}`);
  });

  it('has no block on a sub-issue, which shows its parent link instead, and the link opens the parent', () => {
    setup(storeWith([child(CHILD_A, 43, { title: 'Design the form' })]), { issueRef: 'WEB-43' });
    expect(block()).toBeNull();
    expect(addButton()).toBeNull();
    const link = screen.getByRole('link', { name: /Sub-issue of.*WEB-42.*Fix the login/ });
    expect(link.getAttribute('href')).toBe('/acme/issue/WEB-42');
  });

  it('shows no parent link on an issue without a parent', () => {
    setup(storeWith([]));
    expect(screen.queryByText('Sub-issue of')).toBeNull();
  });

  it('adds a sub-issue with a title and Enter: one issue.create under the parent, in its project, field kept for the next', async () => {
    const { user, mutate } = setup(storeWith([]));
    await user.click(addButton() as HTMLElement);
    expect(document.activeElement).toBe(field());
    await user.type(field(), '  Write the tests{Enter}');
    expect(mutate).toHaveBeenCalledTimes(1);
    const [name, args] = mutate.mock.calls[0] as [string, Record<string, unknown>];
    expect(name).toBe('issue.create');
    expect(args).toMatchObject({ project_id: WEB, parent_id: ISSUE, title: 'Write the tests' });
    expect(args.id).toMatch(/^[0-9a-f-]{36}$/);
    // The field is empty and still there, so the next sub-issue is a title and Enter again.
    expect(field().value).toBe('');
    expect(document.activeElement).toBe(field());
  });

  it('creates nothing for an empty or blank title', async () => {
    const { user, mutate } = setup(storeWith([]));
    await user.click(addButton() as HTMLElement);
    await user.keyboard('{Enter}');
    await user.type(field(), '   {Enter}');
    expect(mutate).not.toHaveBeenCalled();
  });

  it('refuses a title that is too long and keeps the text', async () => {
    const { user, mutate } = setup(storeWith([]));
    await user.click(addButton() as HTMLElement);
    await user.click(field());
    await act(async () => {
      await user.paste('x'.repeat(300));
      await user.keyboard('{Enter}');
    });
    expect(mutate).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('characters or fewer'));
    expect(field().value).toHaveLength(300);
  });

  it('closes on Esc and returns focus to the button, and closes when left empty', async () => {
    const { user } = setup(storeWith([]));
    await user.click(addButton() as HTMLElement);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('textbox', { name: 'Sub-issue title' })).toBeNull();
    expect(document.activeElement).toBe(addButton());

    await user.click(addButton() as HTMLElement);
    await user.click(document.body);
    expect(screen.queryByRole('textbox', { name: 'Sub-issue title' })).toBeNull();
  });

  it('keeps typed text when focus leaves the field', async () => {
    const { user } = setup(storeWith([]));
    await user.click(addButton() as HTMLElement);
    await user.type(field(), 'Half a thought');
    await user.click(document.body);
    expect(field().value).toBe('Half a thought');
  });

  it('does not offer "Add sub-issue" in an archived project, but still lists the sub-issues', () => {
    setup(storeWith([child(CHILD_A, 43)], { archived_at: '2026-12-01T00:00:00.000Z' }));
    expect(addButton()).toBeNull();
    expect(within(block() as HTMLElement).getAllByRole('link')).toHaveLength(1);
  });

  it('shows nothing in an archived project with no sub-issues', () => {
    setup(storeWith([], { archived_at: '2026-12-01T00:00:00.000Z' }));
    expect(block()).toBeNull();
  });

  it('queues the sub-issue while offline (the engine takes it)', async () => {
    const { engine, mutate } = fakeEngine(undefined, OFFLINE);
    // Offline still takes changes (they queue); only a missing engine does not.
    const { user } = setup(storeWith([]), { engine });
    await user.click(addButton() as HTMLElement);
    await user.type(field(), 'Queued{Enter}');
    expect(mutate).toHaveBeenCalledTimes(1);
  });

  it('does not create without an engine', async () => {
    const { user } = setup(storeWith([]), { engine: null });
    await user.click(addButton() as HTMLElement);
    expect(addButton()).not.toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Sub-issue title' })).toBeNull();
  });
});
