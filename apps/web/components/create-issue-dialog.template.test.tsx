// @vitest-environment jsdom
/** Making an issue from a template (#703): the form is filled, and the sub-issues follow the issue, offline too. */
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { emptyDraft } from '../lib/issue/create-issue';
import { id, rows, TEAM, WEB } from '../lib/local-db/testing';
import { QA, teamStatuses } from '../lib/status/testing';
import { StoreProvider } from '../lib/store/hooks';
import { BUG, issueRows } from '../lib/store/issue-fixture';
import { ANA, BEN, OTHER_TEAM, WEBSITE } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import type { SyncStatus } from '../lib/sync';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { templateDueDate } from '../lib/template/apply';
import { findPicker } from '../lib/testing/overlay';
import { clearToasts } from '../lib/toast';
import { CreateIssueDialog } from './create-issue-dialog';
import { fakeEngine, OFFLINE } from './issue-picker-testing';

const GONE = id('e9');
const sub = (title: string, extra: Partial<SyncRow<'issue_template'>['sub_issues'][number]> = {}) => ({
  title,
  description: '',
  status: null,
  priority: null,
  estimate: null,
  assignee_id: null,
  label_ids: [],
  ...extra,
});

const release = rows.template(id('e1'), {
  name: 'Release',
  title: 'Ship the release',
  team_id: TEAM,
  project_id: WEBSITE,
  priority: 'high',
  estimate: 3,
  // Ana is an owner, so she sees every project.
  assignee_id: BEN,
  label_ids: [BUG, GONE],
  due_in_days: 5,
  // The team's scale has no 4, so that sub-issue gets no estimate.
  sub_issues: [sub('Write notes', { priority: 'low', estimate: 4, label_ids: [GONE] }), sub('Tag it', { estimate: 5 })],
});

function setup({
  status,
  issue_template = [release],
}: {
  status?: SyncStatus;
  issue_template?: (typeof release)[];
} = {}) {
  const { engine, mutate } = fakeEngine({ status: 'applied', result: { number: 43 } }, status);
  const store = new Store();
  store.batch((tx) => {
    const team = issueRows.team.map((row) => ({ ...row, estimate_scale: 'fibonacci' as const }));
    tx.replaceConfirmed({ ...issueRows, team, issue_template, team_status: teamStatuses });
    tx.setStatus('ready');
  });
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: id('1') }}>
        <SyncEngineProvider value={engine}>
          <CreateIssueDialog open onOpenChange={() => {}} initial={emptyDraft(WEB)} onOpenIssue={() => {}} />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user: userEvent.setup(), mutate, store };
}

const dialog = () => screen.getByRole('dialog', { name: 'Create issue' });
const chip = (name: RegExp | string) => within(dialog()).getByRole('button', { name });
const pick = async (user: ReturnType<typeof userEvent.setup>, name: RegExp) => {
  await user.click(chip(/^Template:/));
  await user.click(within(await findPicker('Use template')).getByRole('option', { name }));
};

afterEach(() => {
  cleanup();
  clearToasts();
  window.localStorage.clear();
});

describe('the create form with a template', () => {
  it('gives the issue and its sub-issues the team statuses the template names (#775)', async () => {
    const { user, mutate } = setup({
      issue_template: [
        {
          ...release,
          status: 'in_review',
          status_id: QA,
          // A status the team no longer has is left out: its category stands.
          sub_issues: [
            sub('Test it', { status: 'in_review', status_id: QA }),
            sub('Tag it', { status: 'todo', status_id: id('ee') }),
          ],
        },
      ],
    });
    await pick(user, /Release/);
    expect(chip('Status: QA')).toBeTruthy();
    await user.click(chip(/^Create issue/));
    const [parent, test, tag] = mutate.mock.calls.map(([, args]) => args);
    expect(parent).toMatchObject({ status: 'in_review', status_id: QA });
    expect(test).toMatchObject({ status: 'in_review', status_id: QA });
    expect(tag).toMatchObject({ status: 'todo' });
    expect(tag).not.toHaveProperty('status_id');
  });

  it('has no template chip while there are no templates', () => {
    setup({ issue_template: [] });
    expect(within(dialog()).queryByRole('button', { name: /^Template/ })).toBeNull();
  });

  it('fills the form and makes the issue and then its sub-issues, offline too', async () => {
    const { user, mutate } = setup({ status: OFFLINE });
    await pick(user, /Release/);
    expect((screen.getByRole('textbox', { name: 'Issue title' }) as HTMLInputElement).value).toBe('Ship the release');
    expect(chip('Project: Website')).toBeTruthy();
    expect(chip('Priority: High')).toBeTruthy();
    expect(chip('Estimate: 3 points')).toBeTruthy();
    expect(chip('Labels: Bug')).toBeTruthy();
    expect(within(dialog()).getByText('Also creates 2 sub-issues.')).toBeTruthy();
    expect(chip(/^Due date: (?!none)/)).toBeTruthy();

    await user.click(chip(/^Create issue/));
    expect(mutate).toHaveBeenCalledTimes(3);
    const [parent, notes, tag] = mutate.mock.calls.map(([, args]) => args);
    expect(parent).toMatchObject({
      project_id: WEBSITE,
      title: 'Ship the release',
      priority: 'high',
      estimate: 3,
      assignee_id: BEN,
      label_ids: [BUG],
      due_date: templateDueDate(5),
    });
    expect(notes).toEqual({
      id: expect.any(String),
      project_id: WEBSITE,
      parent_id: parent?.id,
      title: 'Write notes',
      priority: 'low',
    });
    expect(tag).toMatchObject({ parent_id: parent?.id, title: 'Tag it', estimate: 5 });
  });

  it('sends a template’s Backlog, so it is not triaged, and drops it with the template (#708)', async () => {
    const backlog = rows.template(id('e3'), { name: 'Chore', title: 'Tidy up', status: 'backlog' });
    const { user, mutate } = setup({ issue_template: [backlog] });
    await pick(user, /Chore/);
    await user.click(chip(/^Create issue/));
    expect(mutate.mock.calls[0]?.[1]).toMatchObject({ title: 'Tidy up', status: 'backlog' });
  });

  it('moves to the team of a team template, and brings nothing once the template is taken off', async () => {
    const mobile = rows.template(id('e2'), { name: 'Mobile bug', team_id: OTHER_TEAM, sub_issues: [sub('Repro')] });
    const { user, mutate } = setup({ issue_template: [mobile] });
    await pick(user, /Mobile bug/);
    expect(chip('Project: Mobile')).toBeTruthy();
    await pick(user, /No template/);
    // The project the template moved the form to goes back with it.
    expect(chip('Project: Triage')).toBeTruthy();
    await user.type(screen.getByRole('textbox', { name: 'Issue title' }), 'Crash');
    await user.click(chip(/^Create issue/));
    expect(mutate).toHaveBeenCalledExactlyOnceWith(
      'issue.create',
      expect.objectContaining({ project_id: WEB, title: 'Crash' }),
    );
  });

  it('takes back what a template filled in when another is picked or none, and keeps what was typed', async () => {
    const chore = rows.template(id('e3'), { name: 'Chore', team_id: TEAM });
    const { user, mutate } = setup({ issue_template: [release, chore] });
    await user.type(screen.getByRole('textbox', { name: 'Issue title' }), 'Typed');
    await pick(user, /Release/);
    await pick(user, /Chore/);
    expect((screen.getByRole('textbox', { name: 'Issue title' }) as HTMLInputElement).value).toBe('Typed');
    // A team template of the same team leaves the form on its own project, not the one the first template picked.
    expect(chip('Project: Triage')).toBeTruthy();
    expect(chip('Priority: No priority')).toBeTruthy();
    await pick(user, /No template/);
    await user.click(chip(/^Create issue/));
    expect(mutate).toHaveBeenCalledExactlyOnceWith('issue.create', {
      id: expect.any(String),
      project_id: WEB,
      title: 'Typed',
    });
  });

  it('keeps what was changed after the template when it is taken off', async () => {
    const { user, mutate } = setup();
    await pick(user, /Release/);
    const title = screen.getByRole('textbox', { name: 'Issue title' });
    await user.clear(title);
    await user.type(title, 'Mine');
    await pick(user, /No template/);
    await user.click(chip(/^Create issue/));
    expect(mutate).toHaveBeenCalledExactlyOnceWith('issue.create', {
      id: expect.any(String),
      project_id: WEB,
      title: 'Mine',
    });
  });

  it('does not make the issue of a template deleted meanwhile without saying so', async () => {
    const { user, mutate, store } = setup();
    await pick(user, /Release/);
    act(() => store.batch((tx) => tx.replaceConfirmed({ ...issueRows, issue_template: [] })));
    await user.click(chip(/^Create issue/));
    expect(mutate).not.toHaveBeenCalled();
    expect(within(dialog()).getByText(/The template is gone/)).toBeTruthy();
    await user.click(chip(/^Create issue/));
    expect(mutate).toHaveBeenCalledExactlyOnceWith('issue.create', expect.objectContaining({ project_id: WEBSITE }));
  });

  it('makes the sub-issues once: “Create more” takes the template off for the next issue', async () => {
    const { user, mutate } = setup();
    await pick(user, /Release/);
    await user.click(within(dialog()).getByRole('switch', { name: 'Create more' }));
    await user.click(chip(/^Create issue/));
    expect(mutate).toHaveBeenCalledTimes(3);
    expect(chip('Template: none')).toBeTruthy();
    await user.type(screen.getByRole('textbox', { name: 'Issue title' }), 'Next one');
    await user.click(chip(/^Create issue/));
    expect(mutate).toHaveBeenCalledTimes(4);
  });
});
