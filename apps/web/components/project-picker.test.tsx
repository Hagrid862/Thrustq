// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ISSUE, issueRows } from '../lib/store/issue-fixture';
import { APPS, BEN, OPS, SECURITY, WEBSITE } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import { toast } from '../lib/toast';
import { fakeEngine, OFFLINE, openWithKeyboard, optionTexts, renderPicker } from './issue-picker-testing';
import { ProjectPicker } from './project-picker';

vi.mock('../lib/toast', () => ({ toast: vi.fn() }));
vi.mock('../lib/report-error', () => ({ safeReportError: vi.fn() }));

const picker = (issueId: string) => (
  <ProjectPicker issueId={issueId} trigger={<button type="button">Project</button>} />
);
const list = () => screen.getByRole('listbox', { name: 'Move to project' });

describe('ProjectPicker', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('lists the projects an owner sees across teams, grouped by team, without the issue’s own project', async () => {
    const { user } = renderPicker(picker);
    await openWithKeyboard(user, 'Project');
    expect(optionTexts(list())).toEqual(['Mobile', 'Ops', 'Security', 'Website']);
    expect(within(list()).getAllByRole('group').length).toBe(2);
    expect(screen.queryByRole('option', { name: 'Triage' })).toBeNull();
    // The archived project has no place here.
    expect(screen.queryByRole('option', { name: 'Old' })).toBeNull();
  });

  it('lists only the projects a member can see', async () => {
    const { user } = renderPicker(picker, { userId: BEN });
    await openWithKeyboard(user, 'Project');
    // Ops is private and Ben is not in it; Mobile is in a team he is not in.
    expect(optionTexts(list())).toEqual(['Security', 'Website']);
    expect(APPS).toBeTruthy();
  });

  it('names the team when two projects share a name', async () => {
    const store = new Store();
    store.batch((tx) => {
      tx.replaceConfirmed({
        ...issueRows,
        project: issueRows.project.map((p) => (p.id === APPS ? { ...p, name: 'Website' } : p)),
      });
      tx.setStatus('ready');
    });
    const { user } = renderPicker(picker, { store });
    await openWithKeyboard(user, 'Project');
    expect(optionTexts(list())).toEqual(['Website (Apps)', 'Ops', 'Security', 'Website (Web)']);
  });

  it('filters by name or prefix and asks before moving, with the keyboard alone', async () => {
    const fake = fakeEngine({ status: 'applied', result: { number: 7 } });
    const { user } = renderPicker(picker, { engine: fake.engine });
    await openWithKeyboard(user, 'Project');
    await user.keyboard('site{Enter}');
    expect(fake.mutate).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog', { name: 'Move WEB-42 to Website?' });
    expect(dialog.textContent).toContain('WEB-42 will get a new ID in Website. Links to WEB-42 will keep working.');
    expect(dialog.textContent).not.toContain('unassigned');
    await user.click(within(dialog).getByRole('button', { name: 'Move issue' }));
    await waitFor(() =>
      expect(fake.mutate).toHaveBeenCalledWith('issue.move', { issue_id: ISSUE, project_id: WEBSITE }),
    );
    await waitFor(() => expect(toast).toHaveBeenCalledWith('WEB-42 moved to SITE-7.'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('sends nothing when the confirmation is cancelled', async () => {
    const fake = fakeEngine();
    const { user } = renderPicker(picker, { engine: fake.engine });
    await openWithKeyboard(user, 'Project');
    await user.keyboard('sec{Enter}');
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(fake.mutate).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says who will be unassigned when the assignee cannot see the target (D9)', async () => {
    const { user } = renderPicker(picker);
    await openWithKeyboard(user, 'Project');
    // Ben is the assignee; Ops is private and he is not in it.
    await user.keyboard('ops{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'Move WEB-42 to Ops?' });
    expect(dialog.textContent).toContain('Ben will be unassigned.');
    expect(OPS).toBeTruthy();
  });

  it('keeps the assignee when they can see the target', async () => {
    const { user } = renderPicker(picker);
    await openWithKeyboard(user, 'Project');
    await user.keyboard('security{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'Move WEB-42 to Security?' });
    expect(dialog.textContent).not.toContain('unassigned');
    expect(SECURITY).toBeTruthy();
  });

  it('is online-only: offline every row is disabled with "Needs a connection"', async () => {
    const fake = fakeEngine(undefined, OFFLINE);
    const { user } = renderPicker(picker, { engine: fake.engine });
    await openWithKeyboard(user, 'Project');
    for (const option of within(list()).getAllByRole('option')) {
      expect(option.getAttribute('aria-disabled')).toBe('true');
    }
    expect(screen.getByText('Needs a connection')).toBeTruthy();
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('dialog', { name: /^Move WEB/ })).toBeNull();
    expect(fake.mutate).not.toHaveBeenCalled();
  });

  it('treats a sync error like offline: the indicator shows it, so the move waits too', async () => {
    const fake = fakeEngine(undefined, { ...OFFLINE, state: 'error' });
    const { user } = renderPicker(picker, { engine: fake.engine });
    await openWithKeyboard(user, 'Project');
    for (const option of within(list()).getAllByRole('option')) {
      expect(option.getAttribute('aria-disabled')).toBe('true');
    }
    expect(screen.getByText('Needs a connection')).toBeTruthy();
    expect(fake.mutate).not.toHaveBeenCalled();
  });

  it('does not open while sync is not running', async () => {
    const { user } = renderPicker(picker, { engine: null });
    await user.click(screen.getByRole('button', { name: 'Project' }));
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
