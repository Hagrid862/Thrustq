// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetAnnouncements } from '../lib/announce';
import { id } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { ISSUE, issueRows, issueStore } from '../lib/store/issue-fixture';
import { ANA } from '../lib/store/sidebar-fixture';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { findPicker } from '../lib/testing/overlay';
import { fakeEngine } from './issue-picker-testing';
import { IssueView } from './issue-view';

// #696: the Milestone row of the issue view.

vi.mock('next/navigation', () => ({ useParams: () => ({ workspace: 'acme' }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

const ALPHA = id('f1');

function setup({ milestones, milestoneId = null }: { milestones: boolean; milestoneId?: string | null }) {
  const store = issueStore();
  const issue = store.row('issue', ISSUE) as SyncRow<'issue'>;
  const alpha: SyncRow<'milestone'> = {
    id: ALPHA,
    workspace_id: id('1'),
    project_id: issue.project_id,
    name: 'Alpha',
    description: '',
    target_date: null,
    created_at: issue.created_at,
    updated_at: issue.created_at,
  };
  store.batch((tx) => {
    tx.replaceConfirmed({
      ...issueRows,
      milestone: milestones ? [alpha] : [],
      issue: issueRows.issue.map((row) => (row.id === ISSUE ? { ...row, milestone_id: milestoneId } : row)),
    });
  });
  const fake = fakeEngine();
  const user = userEvent.setup();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: id('1') }}>
        <SyncEngineProvider value={fake.engine}>
          <IssueView workspace="acme" issueRef="WEB-42" />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user, mutate: fake.mutate };
}

const row = () => screen.queryByRole('button', { name: /^Milestone:/ });

describe('IssueProperties: Milestone row', () => {
  afterEach(() => {
    cleanup();
    resetAnnouncements();
  });

  it('has no row while the project has no milestones', () => {
    setup({ milestones: false });
    expect(row()).toBeNull();
  });

  it('names the milestone the issue is in', () => {
    setup({ milestones: true, milestoneId: ALPHA });
    expect(row()?.getAttribute('aria-label')).toBe('Milestone: Alpha');
  });

  it('sets the milestone from the picker', async () => {
    const { user, mutate } = setup({ milestones: true });
    expect(row()?.getAttribute('aria-label')).toBe('Milestone: No milestone');
    await user.click(row() as HTMLElement);
    await findPicker('Set milestone');
    await user.keyboard('alpha{Enter}');
    expect(mutate).toHaveBeenCalledWith('issue.set_milestone', { issue_id: ISSUE, milestone_id: ALPHA });
  });
});

describe('IssueProperties: due date from the keyboard (#775)', () => {
  afterEach(cleanup);

  it('goes to the field with ⇧D, and Escape leaves it so that the keys work again', async () => {
    const { user } = setup({ milestones: false });
    const field = screen.getByLabelText('Due date', { selector: 'input' });
    await user.keyboard('{Shift>}D{/Shift}');
    expect(document.activeElement).toBe(field);
    // The first `Esc` closes the calendar, the second leaves the field.
    await user.keyboard('{Escape}');
    expect(document.activeElement).toBe(field);
    await user.keyboard('{Escape}');
    expect(document.activeElement).not.toBe(field);
    await user.keyboard('{Shift>}D{/Shift}');
    expect(document.activeElement).toBe(field);
  });
});
