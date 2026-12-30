// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_DISPLAY_OPTIONS, type DisplayOptions } from '@thrustq/shared';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDisplayOptions } from '../lib/display/use-display-options';
import { EMPTY_FILTERS, type IssueFilters } from '../lib/filters/model';
import { id, rows, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { BUG, DOCS, FEATURE, ISSUE, issueRows, issueStore } from '../lib/store/issue-fixture';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { chooseOption } from '../lib/testing/fields';
import { setViewportWidth } from '../lib/testing/viewport';
import { clearSelectionMemory } from '../lib/use-selection';
import { DisplayButton } from './display-menu';
import { IssueList } from './issue-list';
import { fakeEngine } from './issue-picker-testing';
import { LazyIssueBoard, loadIssueBoard } from './lazy-issue-board';

const createIssue = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => createIssue }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

const panelState = {
  options: DEFAULT_DISPLAY_OPTIONS,
  base: DEFAULT_DISPLAY_OPTIONS,
  changed: false,
  update: () => {},
  reset: () => {},
};

/** A project's list or board with its "Display" button, as the project page has them. */
function Page({ layout, filters }: { layout: 'list' | 'board'; filters?: IssueFilters }) {
  const display = useDisplayOptions(`project:${WEB}`);
  const scope = { projectId: WEB };
  return (
    <>
      <DisplayButton display={display} kind="project" layout={layout} />
      {layout === 'board' ? (
        <LazyIssueBoard
          scope={scope}
          workspace="acme"
          options={display.options}
          onHiddenColumns={(keys) => display.update({ hidden_columns: keys })}
        />
      ) : (
        <IssueList scope={scope} workspace="acme" options={display.options} filters={filters} />
      )}
    </>
  );
}

function show(
  layout: 'list' | 'board' = 'list',
  options?: Partial<DisplayOptions>,
  store = issueStore(),
  filters?: IssueFilters,
) {
  if (options) {
    const stored = { ...DEFAULT_DISPLAY_OPTIONS, ...options };
    window.localStorage.setItem(`thrustq:display:project:${WEB}`, JSON.stringify(stored));
  }
  const fake = fakeEngine();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: id('a2'), workspaceId: id('1') }}>
        <SyncEngineProvider value={fake.engine}>
          <Page layout={layout} filters={filters} />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return fake;
}

beforeAll(() => loadIssueBoard());
beforeEach(() => {
  setViewportWidth(1440);
  createIssue.open.mockClear();
});
afterEach(() => {
  cleanup();
  clearSelectionMemory();
  window.localStorage.clear();
});

describe('display options of a list (#694)', () => {
  it('opens the panel with ⇧V, and Escape closes it (#775)', async () => {
    const user = userEvent.setup();
    show();
    await user.keyboard('{Shift>}V{/Shift}');
    expect(await screen.findByRole('dialog', { name: 'Display options' })).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Display options' })).toBeNull();
  });

  it('regroups from the menu, and a group’s "+" starts an issue in that group', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: 'Display' }));
    const panel = await screen.findByRole('dialog', { name: 'Display options' });
    await chooseOption(user, within(panel).getByRole('combobox', { name: 'Grouping' }), 'Priority');
    // The panel traps focus: the page behind it is read again once it is closed.
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'Medium 1 issue' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Todo 1 issue' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Create issue in Medium' }));
    expect(createIssue.open).toHaveBeenCalledWith({ projectId: WEB, priority: 'medium' });
  });

  it('shows and hides what a row shows, and offers the way back', async () => {
    const user = userEvent.setup();
    show();
    const row = () => screen.getByRole('group', { name: /WEB-42/ });
    expect(within(row()).getByText('WEB-42')).toBeTruthy();
    /** Opens the panel, presses one of its buttons and closes it. */
    const press = async (name: string) => {
      await user.click(screen.getByRole('button', { name: 'Display' }));
      const panel = await screen.findByRole('dialog', { name: 'Display options' });
      await user.click(within(panel).getByRole('button', { name }));
      await user.keyboard('{Escape}');
    };
    await press('ID');
    expect(within(row()).queryByText('WEB-42')).toBeNull();
    await press('Reset to default');
    expect(within(row()).getByText('WEB-42')).toBeTruthy();
  });

  it('keeps the labels picker and the selection on the issue while its row moves to another label (#694)', async () => {
    const user = userEvent.setup();
    const store = issueStore();
    // A second issue under "Bug", which would take the selection if it stayed at its position.
    const other = { ...rows.issue(id('d3'), WEB, 43), title: 'Another one' };
    const withLabels = (first: string) => ({
      ...issueRows,
      issue: [...issueRows.issue, other],
      issue_label: [
        { ...rows.issueLabel(id('f1'), ISSUE), label_id: first },
        { ...rows.issueLabel(id('f3'), other.id), label_id: BUG },
      ],
    });
    store.batch((tx) => {
      tx.replaceConfirmed(withLabels(BUG));
    });
    show('list', { group_by: 'label' }, store);
    // The only label is swapped for another: the row under the old one leaves, one under the new one arrives.
    const relabel = (label: string) =>
      act(() => {
        store.batch((tx) => {
          tx.replaceConfirmed(withLabels(label));
        });
      });
    const row = () => screen.getByRole('group', { name: /WEB-42/ });
    await user.keyboard('j');
    relabel(FEATURE);
    expect(row().hasAttribute('data-selected')).toBe(true);
    await user.keyboard('l');
    await screen.findByRole('combobox');
    relabel(DOCS);
    expect(screen.getByRole('combobox')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(row().hasAttribute('data-selected')).toBe(true);
  });

  it('says so when the filters match only completed issues and those are hidden', () => {
    const store = issueStore();
    store.batch((tx) => {
      tx.replaceConfirmed({ ...issueRows, issue: issueRows.issue.map((row) => ({ ...row, status: 'done' })) });
    });
    show('list', { show_completed: false }, store, {
      ...EMPTY_FILTERS,
      conditions: [{ field: 'status', op: 'is_any_of', values: ['done'] }],
    });
    expect(screen.getByText('Nothing to show with these display options.')).toBeTruthy();
  });

  it('has no group headers when ungrouped', () => {
    show('list', { group_by: 'none' });
    expect(screen.getByRole('group', { name: /WEB-42/ })).toBeTruthy();
    expect(screen.queryByRole('heading')).toBeNull();
  });
});

describe('display options of a board (#694)', () => {
  it('hides a column and shows it again', async () => {
    const user = userEvent.setup();
    show('board');
    await user.click(screen.getByRole('button', { name: 'Hide Todo column' }));
    expect(screen.queryByRole('group', { name: 'Todo 1 issue' })).toBeNull();
    const hidden = screen.getByRole('region', { name: 'Hidden columns' });
    await user.click(within(hidden).getByRole('button', { name: 'Show Todo column' }));
    expect(screen.getByRole('group', { name: 'Todo 1 issue' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Hidden columns' })).toBeNull();
  });

  it('offers the layout in the panel, where a narrow header has no switch', async () => {
    const user = userEvent.setup();
    const onLayoutChange = vi.fn();
    render(
      <StoreProvider store={issueStore()}>
        <DisplayButton display={panelState} kind="project" layout="list" onLayoutChange={onLayoutChange} />
      </StoreProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Display' }));
    const panel = await screen.findByRole('dialog', { name: 'Display options' });
    await user.click(within(panel).getByRole('radio', { name: 'Board' }));
    expect(onLayoutChange).toHaveBeenCalledWith('board');
  });

  it('makes columns of priorities', () => {
    show('board', { group_by: 'priority' });
    expect(screen.getByRole('group', { name: 'Medium 1 issue' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Urgent 0 issues' })).toBeTruthy();
  });
});
