// @vitest-environment jsdom
/** The Templates page of #703: the list, who may change what, and the editor. */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SyncRow } from '@thrustq/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { id, rows, TEAM, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { BUG, issueRows } from '../lib/store/issue-fixture';
import { ANA, BEN, SECURITY, WEBSITE } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import type { MutationOutcome, SyncStatus } from '../lib/sync';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { findPicker } from '../lib/testing/overlay';
import { fakeEngine, OFFLINE } from './issue-picker-testing';
import { TemplatesView } from './templates-view';

vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

const WORKSPACE_TEMPLATE = id('e1');
const WEEKLY = id('e2');

const templates: SyncRow<'issue_template'>[] = [
  rows.template(WORKSPACE_TEMPLATE, { name: 'Bug report' }),
  rows.template(WEEKLY, {
    name: 'Release',
    team_id: TEAM,
    project_id: WEBSITE,
    repeat_unit: 'week',
    repeat_every: 2,
    repeat_from: '2027-01-04',
    repeat_next: '2027-01-04',
    repeat_by: ANA,
    sub_issues: [
      {
        title: 'Notes',
        description: '',
        status: null,
        priority: null,
        estimate: null,
        assignee_id: null,
        label_ids: [],
      },
    ],
  }),
];

function show({
  userId = ANA,
  status,
  answer,
  issue_template = templates,
}: {
  userId?: string;
  status?: SyncStatus;
  answer?: MutationOutcome;
  issue_template?: SyncRow<'issue_template'>[];
} = {}) {
  const { engine, mutate } = fakeEngine(answer, status);
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed({ ...issueRows, issue_template });
    tx.setStatus('ready');
  });
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId, workspaceId: id('1') }}>
        <SyncEngineProvider value={engine}>
          <TemplatesView />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { user: userEvent.setup(), mutate };
}

const openNew = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: 'New template' }));
  return screen.findByRole('dialog', { name: 'New template' });
};

const pick = async (user: ReturnType<typeof userEvent.setup>, chip: HTMLElement, picker: string, option: RegExp) => {
  await user.click(chip);
  await user.click(within(await findPicker(picker)).getByRole('option', { name: option }));
};

afterEach(cleanup);

describe('the templates page', () => {
  it('groups the templates and says what repeats', () => {
    show();
    expect(screen.getByRole('list', { name: 'Workspace templates' }).textContent).toBe(
      'Bug reportDoesn’t repeat–No project–',
    );
    const web = screen.getByRole('list', { name: 'Web templates' });
    expect(web.textContent).toContain('Every 2 weeks · next Jan 4, 2027 · Website · 1 sub-issue');
  });

  it('leaves out the columns no template fills', () => {
    show({ issue_template: [templates[0] as SyncRow<'issue_template'>] });
    expect(screen.queryByText('Repeats')).toBeNull();
    expect(screen.queryByText('No project')).toBeNull();
    expect(screen.getByRole('list', { name: 'Workspace templates' }).textContent).toBe('Bug report');
  });

  it('says why a schedule is paused', () => {
    const hidden = { ...(templates[1] as SyncRow<'issue_template'>), project_id: SECURITY, repeat_by: id('a3') };
    show({ issue_template: [hidden] });
    expect(screen.getByRole('list', { name: 'Web templates' }).textContent).toContain(
      "paused: the person who saved it can't see the project",
    );
  });

  it('gives a member no actions on a workspace template, and only their teams for a new one', async () => {
    const { user } = show({ userId: BEN });
    expect(screen.queryByRole('button', { name: 'Actions for Bug report' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Actions for Release' })).toBeTruthy();
    const dialog = await openNew(user);
    await user.click(within(dialog).getByRole('button', { name: 'For: Web' }));
    const places = within(await findPicker('For')).getAllByRole('option');
    expect(places.map((option) => option.textContent)).toEqual(['Web']);
  });

  it('makes a team template with a preset, a sub-issue and a schedule', async () => {
    const { user, mutate } = show({ userId: BEN });
    const dialog = await openNew(user);
    await user.type(within(dialog).getByRole('textbox', { name: 'Template name' }), 'Rota');
    await pick(user, within(dialog).getByRole('button', { name: 'Priority: none' }), 'Set priority', /High/);
    await pick(user, within(dialog).getByRole('button', { name: 'Labels: none' }), 'Add labels', /Bug/);
    await user.keyboard('{Escape}');
    await pick(user, within(dialog).getByRole('button', { name: 'Due in days: none' }), 'Due in days', /In 3 days/);
    await user.click(within(dialog).getByRole('button', { name: 'Add sub-issue' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Sub-issue 1 title' }), 'Hand over');
    await user.click(within(dialog).getByRole('switch', { name: 'Repeat' }));
    await user.click(within(dialog).getByRole('button', { name: 'Create template' }));
    expect(within(dialog).getByText('Pick the project the issue is made in.')).toBeTruthy();
    expect(mutate).not.toHaveBeenCalled();

    await pick(user, within(dialog).getByRole('button', { name: 'Project: none' }), 'Project', /Triage/);
    await user.click(within(dialog).getByRole('button', { name: 'Create template' }));
    expect(mutate).toHaveBeenCalledExactlyOnceWith(
      'issue_template.create',
      expect.objectContaining({
        team_id: TEAM,
        name: 'Rota',
        priority: 'high',
        label_ids: [BUG],
        project_id: WEB,
        due_in_days: 3,
        sub_issues: [expect.objectContaining({ title: 'Hand over' })],
        repeat: { unit: 'week', every: 1, from: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) },
      }),
    );
  });

  it('asks for a name and a title for every sub-issue', async () => {
    const { user, mutate } = show();
    const dialog = await openNew(user);
    await user.click(within(dialog).getByRole('button', { name: 'Add sub-issue' }));
    expect(document.activeElement).toBe(within(dialog).getByRole('textbox', { name: 'Sub-issue 1 title' }));
    // Only a number in range can be typed into the chip's picker.
    await user.click(within(dialog).getByRole('button', { name: 'Due in days: none' }));
    const days = await findPicker('Due in days');
    await user.keyboard('400');
    expect(within(days).queryAllByRole('option')).toEqual([]);
    await user.keyboard('{Control>}a{/Control}45');
    await user.click(within(days).getByRole('option', { name: 'In 45 days' }));
    expect(within(dialog).getByRole('button', { name: 'Due in days: 45' })).toBeTruthy();
    await user.click(within(dialog).getByRole('button', { name: 'Create template' }));
    expect(within(dialog).getByText('Enter a name.')).toBeTruthy();
    expect(within(dialog).getByText('Give every sub-issue a title.')).toBeTruthy();
    expect(mutate).not.toHaveBeenCalled();
  });

  it('saves an edit with every field, and stays open with the reason when refused', async () => {
    const { user, mutate } = show({
      answer: { status: 'rejected', code: 'archived', message: 'Archived' },
    });
    await user.click(screen.getByRole('button', { name: 'Actions for Release' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Edit…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit template' });
    const name = within(dialog).getByRole('textbox', { name: 'Template name' });
    await user.clear(name);
    await user.type(name, 'Ship it');
    await user.click(within(dialog).getByRole('button', { name: 'Remove sub-issue 1' }));
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(mutate).toHaveBeenCalledExactlyOnceWith(
      'issue_template.update',
      expect.objectContaining({
        template_id: WEEKLY,
        name: 'Ship it',
        project_id: WEBSITE,
        sub_issues: [],
        repeat: { unit: 'week', every: 2, from: '2027-01-04' },
      }),
    );
    expect(await within(dialog).findByText('That project is archived. Pick another one.')).toBeTruthy();
  });

  it('deletes behind a confirmation', async () => {
    const { user, mutate } = show();
    await user.click(screen.getByRole('button', { name: 'Actions for Bug report' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete…' }));
    await user.click(await screen.findByRole('button', { name: 'Delete template' }));
    expect(mutate).toHaveBeenCalledExactlyOnceWith('issue_template.delete', { template_id: WORKSPACE_TEMPLATE });
  });

  it.each(['Edit…', 'Delete…'])('gives focus back to the row’s "⋯" after Cancel on %s', async (item) => {
    const { user } = show();
    await user.click(screen.getByRole('button', { name: 'Actions for Release' }));
    await user.click(await screen.findByRole('menuitem', { name: item }));
    const dialog = await screen.findByRole(item === 'Delete…' ? 'alertdialog' : 'dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Actions for Release' })),
    );
  });

  it('scrolls the first problem into view when the form is refused', async () => {
    const seen: (string | null)[] = [];
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
      seen.push(this.textContent);
    };
    const { user } = show();
    const dialog = await openNew(user);
    await user.click(within(dialog).getByRole('button', { name: 'Create template' }));
    expect(seen).toEqual([expect.stringContaining('Enter a name.')]);
    // Every refused submit, not only the first.
    await user.click(within(dialog).getByRole('button', { name: 'Create template' }));
    expect(seen).toHaveLength(2);
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  });

  it('changes nothing offline, and says so', async () => {
    const { user } = show({ status: OFFLINE });
    await user.click(screen.getByRole('button', { name: 'New template' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(/connection/i)).toBeTruthy();
  });

  it('saves without an assignee who can’t be picked any more', async () => {
    const stale = {
      ...(templates[1] as SyncRow<'issue_template'>),
      assignee_id: id('ee'),
      sub_issues: [
        {
          title: 'Notes',
          description: '',
          status: null,
          priority: null,
          estimate: null,
          assignee_id: id('ee'),
          label_ids: [],
        },
      ],
    };
    const { user, mutate } = show({ issue_template: [stale] });
    await user.click(screen.getByRole('button', { name: 'Actions for Release' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Edit…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Edit template' });
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(mutate).toHaveBeenCalledExactlyOnceWith(
      'issue_template.update',
      expect.objectContaining({ assignee_id: null, sub_issues: [expect.objectContaining({ assignee_id: null })] }),
    );
  });

  it('says why an empty page changes nothing offline', () => {
    show({ issue_template: [], status: OFFLINE });
    expect(screen.getByText(/connection/i)).toBeTruthy();
    expect(screen.getByText('No templates yet')).toBeTruthy();
  });

  it('says there are none yet', () => {
    show({ issue_template: [] });
    expect(screen.getByText('No templates yet')).toBeTruthy();
  });
});
