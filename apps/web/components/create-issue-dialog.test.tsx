// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyDraft } from '../lib/issue/create-issue';
import { id, WEB } from '../lib/local-db/testing';
import { setSingleKeyShortcuts } from '../lib/shortcuts/preference';
import { StoreProvider } from '../lib/store/hooks';
import { BUG, issueStore } from '../lib/store/issue-fixture';
import { ANA, BEN, SECURITY } from '../lib/store/sidebar-fixture';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { findPicker } from '../lib/testing/overlay';
import { clearToasts, getToasts } from '../lib/toast';
import { CreateIssueDialog } from './create-issue-dialog';
import { fakeEngine, OFFLINE } from './issue-picker-testing';

const upload = vi.hoisted(() => vi.fn());
vi.mock('../lib/attachment/upload', () => ({ uploadAttachment: upload }));

function setup({
  answer = { status: 'applied' as const, result: { number: 43 } },
  status,
  initial = emptyDraft(WEB),
}: {
  answer?: Parameters<typeof fakeEngine>[0];
  status?: Parameters<typeof fakeEngine>[1];
  initial?: ReturnType<typeof emptyDraft>;
} = {}) {
  const fake = fakeEngine(answer, status);
  const onOpenChange = vi.fn();
  const onOpenIssue = vi.fn();
  const user = userEvent.setup();
  render(
    <StoreProvider store={issueStore()}>
      <SyncIdentityProvider value={{ userId: ANA, workspaceId: id('1') }}>
        <SyncEngineProvider value={fake.engine}>
          <button type="button">Elsewhere</button>
          <CreateIssueDialog open onOpenChange={onOpenChange} initial={initial} onOpenIssue={onOpenIssue} />
        </SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { ...fake, user, onOpenChange, onOpenIssue };
}

const dialog = () => screen.getByRole('dialog', { name: 'Create issue' });
const title = () => screen.getByRole('textbox', { name: 'Issue title' }) as HTMLInputElement;
const create = () => within(dialog()).getByRole('button', { name: /^Create issue/ });
const chip = (name: RegExp | string) => within(dialog()).getByRole('button', { name });

describe('CreateIssueDialog', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => {
    cleanup();
    clearToasts();
    vi.clearAllMocks();
    setSingleKeyShortcuts(true);
  });

  it('names the Priority, Assignee and Labels chips from their visible label, with the shortcut hint outside the text (Label in Name)', async () => {
    const { user } = setup();
    await user.click(within(dialog()).getByRole('button', { name: /^Add details/ }));
    for (const [name, shortcut, hint] of [
      ['Priority: No priority', 'P', 'P'],
      ['Assignee: Unassigned', 'A', 'A'],
      ['Labels: none', 'L', 'L'],
    ] as const) {
      const button = chip(name);
      expect(button.getAttribute('aria-keyshortcuts')).toBe(shortcut);
      expect(button.querySelector('[data-shortcut-hint]')?.getAttribute('data-shortcut-hint')).toBe(hint);
      // The visible text is the label alone: the hint is not text content, so the name can start with it.
      const visible = (button.textContent ?? '').trim();
      expect(visible).not.toBe('');
      expect(name.toLowerCase()).toContain(visible.toLowerCase());
    }
  });

  it('shows the change the server refuses, with the way to review it, while that keeps the form from being sent', async () => {
    const refused = {
      entry: {
        seq: 1,
        mutation_id: 'm1',
        name: 'issue.set_title',
        args: { issue_id: id('d1'), title: 'New title' },
        state: 'pending' as const,
        result: null,
        error_count: 0,
        applied_mark: null,
      },
      dependents: [],
      waiting: 0,
    };
    const { user } = setup({ status: { ...OFFLINE, state: 'error', stopped: 'refused', refused } });
    expect(within(dialog()).getByText('Sync stopped. Review the change that couldn’t be sent.')).toBeTruthy();
    await user.click(within(dialog()).getByRole('button', { name: 'Review change' }));
    expect(screen.getByRole('dialog', { name: 'A change couldn’t be sent' })).toBeTruthy();
  });

  it('opens collapsed: a modal with the title focused, the project chip, Add details and a disabled Create', () => {
    setup();
    expect(dialog().getAttribute('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(title());
    expect(chip('Project: Triage')).toBeTruthy();
    expect(chip(/^Add details/)).toBeTruthy();
    expect(create().getAttribute('aria-disabled')).toBe('true');
    // Nothing of the full form yet.
    expect(within(dialog()).queryByRole('textbox', { name: 'Description' })).toBeNull();
    expect(within(dialog()).queryByRole('button', { name: /^Status/ })).toBeNull();
  });

  it('returns to the title after a project is picked, so the next Enter creates the issue there', async () => {
    const { user, mutate } = setup();
    await user.type(title(), 'Dark mode{Tab}');
    await findPicker('Project');
    await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('combobox'));
    await user.keyboard('security{Enter}');
    await waitFor(() => expect(document.activeElement).toBe(title()));
    await user.keyboard('{Enter}');
    expect(mutate).toHaveBeenCalledExactlyOnceWith(
      'issue.create',
      expect.objectContaining({ project_id: SECURITY, title: 'Dark mode' }),
    );
  });

  it('returns to the chip on Esc after an earlier pick, so Tab goes on past the picker', async () => {
    const { user } = setup();
    await user.type(title(), 'Dark mode{Tab}');
    await findPicker('Project');
    await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('combobox'));
    await user.keyboard('security{Enter}');
    await waitFor(() => expect(document.activeElement).toBe(title()));
    await user.keyboard('{Tab}');
    await findPicker('Project');
    await waitFor(() => expect(document.activeElement?.getAttribute('role')).toBe('combobox'));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(chip(/^Project:/)));
    await user.keyboard('{Tab}');
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(document.activeElement).not.toBe(title());
  });

  it('creates with Enter from the title: sends issue.create, closes and toasts the ID with Open', async () => {
    const { user, mutate, onOpenChange, onOpenIssue } = setup();
    await user.type(title(), '  Dark mode {Enter}');
    expect(mutate).toHaveBeenCalledTimes(1);
    const [name, args] = mutate.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(name).toBe('issue.create');
    expect(args).toMatchObject({ project_id: WEB, title: 'Dark mode' });
    expect(args.id).toMatch(/^[0-9a-f-]{36}$/);
    // Only what was set is sent.
    expect(Object.keys(args).sort()).toEqual(['id', 'project_id', 'title']);
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    await waitFor(() => expect(getToasts()[0]?.text).toBe('WEB-43 created'));
    getToasts()[0]?.action?.onClick();
    expect(onOpenIssue).toHaveBeenCalledWith('WEB-43', args.id);
    // The last project is remembered for the next time (F7).
    expect(window.localStorage.getItem(`thrustq:last-issue-project:${id('1')}`)).toBe(WEB);
  });

  it('accepts 200 emoji (the server counts characters, not UTF-16 units) and refuses a title that is too long', async () => {
    const { user, mutate } = setup();
    await user.click(title());
    await user.paste('😀'.repeat(200));
    expect(create().getAttribute('aria-disabled')).toBeNull();
    await user.paste('😀'.repeat(56));
    expect(create().getAttribute('aria-disabled')).toBe('true');
    expect(within(dialog()).getByRole('status').textContent).toBe('Use 255 characters or fewer in the title.');
    await user.keyboard('{Enter}');
    expect(mutate).not.toHaveBeenCalled();
  });

  it('does nothing on Enter or Create while the title is empty', async () => {
    const { user, mutate, onOpenChange } = setup();
    await user.keyboard('{Enter}');
    await user.click(create());
    await user.type(title(), '   {Enter}');
    expect(mutate).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('creates offline at once and says WEB-? (F17)', async () => {
    // Offline the engine never answers: the number comes after the connection is back.
    const { user, onOpenChange } = setup({ answer: new Promise(() => {}) as never, status: OFFLINE });
    await user.type(title(), 'Works on a plane{Enter}');
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    await waitFor(() => expect(getToasts()[0]?.text).toBe('WEB-? created'));
  });

  it('says nothing when the server refuses it, and keeps no toast of its own', async () => {
    const { user, onOpenChange } = setup({
      answer: { status: 'rejected', code: 'forbidden', message: 'No', retryable: false } as never,
    });
    await user.type(title(), 'Nope{Enter}');
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    await act(async () => {});
    expect(getToasts()).toHaveLength(0);
  });

  it('stays open when mutate sends nothing (sync is not running)', async () => {
    const fake = fakeEngine();
    fake.mutate.mockImplementation(async () => null as never);
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    render(
      <StoreProvider store={issueStore()}>
        <SyncIdentityProvider value={{ userId: ANA, workspaceId: id('1') }}>
          <SyncEngineProvider value={fake.engine}>
            <CreateIssueDialog open onOpenChange={onOpenChange} initial={emptyDraft(WEB)} onOpenIssue={vi.fn()} />
          </SyncEngineProvider>
        </SyncIdentityProvider>
      </StoreProvider>,
    );
    await user.type(title(), 'Kept{Enter}');
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(title().value).toBe('Kept');
  });

  it('expands with ⇧Enter: the description gets focus, then every property and ⌘Enter creates from it', async () => {
    const { user, mutate, onOpenChange } = setup();
    await user.type(title(), 'Fix the login');
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    expect(mutate).not.toHaveBeenCalled();
    const description = screen.getByRole('textbox', { name: 'Description' });
    await waitFor(() => expect(document.activeElement).toBe(description));
    for (const name of [
      /^Project:/,
      /^Status: Backlog/,
      /^Priority: No priority/,
      /^Assignee: Unassigned/,
      /^Labels: none/,
    ]) {
      expect(chip(name)).toBeTruthy();
    }
    expect(within(dialog()).queryByRole('button', { name: /^Add details/ })).toBeNull();
    await user.type(description, 'Steps to reproduce');
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate).toHaveBeenCalledWith(
      'issue.create',
      expect.objectContaining({ title: 'Fix the login', description: 'Steps to reproduce' }),
    );
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it('also expands with the Add details button, and Enter in the expanded title moves to the description', async () => {
    const { user, mutate } = setup();
    await user.click(chip(/^Add details/));
    await user.click(title());
    await user.keyboard('A title{Enter}');
    expect(mutate).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Description' }));
  });

  it('sets status, priority, assignee and labels from their pickers and sends them', async () => {
    const { user, mutate } = setup();
    await user.type(title(), 'All set');
    await user.keyboard('{Shift>}{Enter}{/Shift}');

    await user.click(chip(/^Status:/));
    await user.click(screen.getByRole('option', { name: 'In Progress' }));
    await user.click(chip(/^Priority:/));
    await user.click(screen.getByRole('option', { name: 'Urgent' }));
    await user.click(chip(/^Assignee:/));
    await user.click(screen.getByRole('option', { name: 'Assign to me' }));
    await user.click(chip(/^Labels:/));
    await user.click(screen.getByRole('option', { name: 'Bug' }));
    await user.keyboard('{Escape}');
    expect(chip('Labels: Bug')).toBeTruthy();
    // With more than one the chip shows the count, and the name starts with what it shows (WCAG 2.5.3).
    await user.click(chip(/^Labels:/));
    await user.click(screen.getByRole('option', { name: 'Docs' }));
    await user.keyboard('{Escape}');
    expect(chip('2 labels: Bug, Docs')).toBeTruthy();
    await user.click(chip(/^2 labels:/));
    await user.click(screen.getByRole('option', { name: 'Docs' }));
    await user.keyboard('{Escape}');
    expect(chip('Labels: Bug')).toBeTruthy();
    expect(chip('Status: In Progress')).toBeTruthy();

    await user.click(create());
    expect(mutate).toHaveBeenCalledWith('issue.create', {
      id: expect.any(String),
      project_id: WEB,
      title: 'All set',
      status: 'in_progress',
      priority: 'urgent',
      assignee_id: ANA,
      label_ids: [BUG],
    });
  });

  it('opens the pickers with P, A and L from a chip', async () => {
    const { user } = setup();
    await user.type(title(), 'Keys');
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    chip(/^Status:/).focus();
    await user.keyboard('p');
    expect(await screen.findByRole('listbox', { name: 'Set priority' })).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    chip(/^Status:/).focus();
    await user.keyboard('a');
    expect(await screen.findByRole('listbox', { name: 'Assign to' })).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    chip(/^Status:/).focus();
    await user.keyboard('l');
    expect(await screen.findByRole('listbox', { name: 'Add labels' })).toBeTruthy();
  });

  it('opens no picker with P, A or L from a chip when the single-key shortcuts are off (WCAG 2.1.4)', async () => {
    setSingleKeyShortcuts(false);
    const { user } = setup();
    await user.type(title(), 'Keys');
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    chip(/^Status:/).focus();
    await user.keyboard('pal');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(chip(/^Priority:/).getAttribute('aria-keyshortcuts')).toBeNull();
  });

  it('opens the project picker with Tab from the collapsed title; Esc returns focus to the chip', async () => {
    const { user, mutate } = setup();
    await user.type(title(), 'Move me');
    await user.keyboard('{Tab}');
    const list = await findPicker('Project');
    await user.keyboard('secu');
    expect(
      within(list)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Security']);
    await user.keyboard('{Enter}');
    expect(chip('Project: Security')).toBeTruthy();
    await user.click(create());
    expect(mutate).toHaveBeenCalledWith('issue.create', expect.objectContaining({ project_id: SECURITY }));
  });

  it('returns focus to the project chip on Esc', async () => {
    const { user } = setup();
    await user.keyboard('{Tab}');
    await findPicker('Project');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(chip('Project: Triage')));
  });

  it('lists only the projects the person can see, grouped by team', async () => {
    const { user } = setup();
    await user.keyboard('{Tab}');
    const list = await screen.findByRole('listbox', { name: 'Project' });
    const names = within(list)
      .getAllByRole('option')
      .map((option) => option.textContent);
    expect(names).toContain('Security');
    expect(names).not.toContain('Old');
  });

  it('clears an assignee who cannot see the new project and says so', async () => {
    // Web's Triage is public; Ops is private and Ben is not in it.
    const { user } = setup({ initial: { ...emptyDraft(WEB), assigneeId: BEN } });
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    expect(chip(/^Assignee: Ben/)).toBeTruthy();
    await user.click(chip(/^Project:/));
    await user.click(screen.getByRole('option', { name: 'Ops' }));
    expect(chip('Assignee: Unassigned')).toBeTruthy();
    expect(within(dialog()).getByRole('status').textContent).toBe("Ben was unassigned: they can't see Ops.");
  });

  it('closes an untouched form on Esc without asking', async () => {
    const { user, onOpenChange } = setup();
    await user.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('asks "Discard this issue?" on Esc with content; Cancel keeps it, Discard issue closes', async () => {
    const { user, onOpenChange } = setup();
    await user.type(title(), 'Half written');
    await user.keyboard('{Escape}');
    const ask = await screen.findByRole('alertdialog', { name: 'Discard this issue?' });
    expect(onOpenChange).not.toHaveBeenCalled();
    await user.click(within(ask).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(title().value).toBe('Half written');
    expect(onOpenChange).not.toHaveBeenCalled();

    await user.keyboard('{Escape}');
    await user.click(await screen.findByRole('button', { name: 'Discard issue' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('the @ picker in the description: lists who can see the project, and Esc closes only the list (no discard question)', async () => {
    const { user, onOpenChange } = setup({ initial: emptyDraft(SECURITY) });
    await user.click(within(dialog()).getByRole('button', { name: /^Add details/ }));
    await user.type(await screen.findByRole('textbox', { name: 'Description' }), 'Ask @');
    const names = () => screen.queryAllByRole('option').map((option) => option.querySelector('.truncate')?.textContent);
    // The private project's people: its owner and its member who is in the team, not Cal, and not Dee who left.
    expect(names()).toEqual(['Ana', 'Ben']);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox', { name: 'People' })).toBeNull();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalled();
    // The next Esc is the dialog's own: the text is content, so it asks.
    await user.keyboard('{Escape}');
    expect(await screen.findByRole('alertdialog', { name: 'Discard this issue?' })).toBeTruthy();
  });

  it('counts a changed property as content, but not the project or the status the opener set', async () => {
    const { user, onOpenChange } = setup({ initial: emptyDraft(WEB, 'in_progress') });
    await user.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('does not close on a click outside (the scrim never closes a dialog)', async () => {
    const { user, onOpenChange } = setup();
    await user.click(document.body);
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});

describe('CreateIssueDialog attachments (#701)', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => {
    cleanup();
    clearToasts();
    vi.clearAllMocks();
  });

  it('sends a file to the workspace, and does not create the issue before it has arrived', async () => {
    let done: (outcome: unknown) => void = () => {};
    upload.mockImplementation(() => new Promise((resolve) => (done = resolve)));
    const { user, mutate } = setup();
    await user.type(title(), 'With a file');
    await user.click(within(dialog()).getByRole('button', { name: /^Add details/ }));
    expect(within(dialog()).getByRole('button', { name: 'Attach a file' })).toBeDefined();
    const file = new File(['x'], 'log.txt', { type: 'text/plain' });
    await user.upload(document.querySelector('input[type="file"]') as HTMLInputElement, file);
    await waitFor(() => expect(upload).toHaveBeenCalledWith({ workspaceId: id('1') }, file));

    await user.click(create());
    expect(mutate).not.toHaveBeenCalled();

    await act(async () => done({ kind: 'done', markdown: '[log.txt](/api/attachments/1)' }));
    await user.click(create());
    await waitFor(() => expect(mutate).toHaveBeenCalled());
    expect(mutate.mock.calls[0]?.[1]).toMatchObject({
      description: expect.stringContaining('[log.txt](/api/attachments/1)'),
    });
  });
});
