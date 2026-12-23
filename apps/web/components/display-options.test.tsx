// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DEFAULT_DISPLAY_OPTIONS, type DisplayOptions } from '@thrustq/shared';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDisplayOptions } from '../lib/display/use-display-options';
import { id, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { issueStore } from '../lib/store/issue-fixture';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { setViewportWidth } from '../lib/testing/viewport';
import { clearSelectionMemory } from '../lib/use-selection';
import { DisplayButton } from './display-menu';
import { IssueList } from './issue-list';
import { fakeEngine } from './issue-picker-testing';
import { LazyIssueBoard, loadIssueBoard } from './lazy-issue-board';

const createIssue = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock('./create-issue-provider', () => ({ useCreateIssue: () => createIssue }));

/** A project's list or board with its "Display" button, as the project page has them. */
function Page({ layout }: { layout: 'list' | 'board' }) {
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
        <IssueList scope={scope} workspace="acme" options={display.options} />
      )}
    </>
  );
}

function show(layout: 'list' | 'board' = 'list', options?: Partial<DisplayOptions>) {
  if (options) {
    const stored = { ...DEFAULT_DISPLAY_OPTIONS, ...options };
    window.localStorage.setItem(`thrustq:display:project:${WEB}`, JSON.stringify(stored));
  }
  const fake = fakeEngine();
  render(
    <StoreProvider store={issueStore()}>
      <SyncIdentityProvider value={{ userId: id('a2'), workspaceId: id('1') }}>
        <SyncEngineProvider value={fake.engine}>
          <Page layout={layout} />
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
  it('regroups from the menu, and a group’s "+" starts an issue in that group', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: 'Display' }));
    const panel = await screen.findByRole('dialog', { name: 'Display options' });
    await user.selectOptions(within(panel).getByRole('combobox', { name: 'Grouping' }), 'priority');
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

  it('makes columns of priorities', () => {
    show('board', { group_by: 'priority' });
    expect(screen.getByRole('group', { name: 'Medium 1 issue' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Urgent 0 issues' })).toBeTruthy();
  });
});
