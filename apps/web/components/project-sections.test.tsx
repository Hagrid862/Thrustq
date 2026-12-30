// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ISSUE, issueRows } from '../lib/store/issue-fixture';
import { APPS, BEN, OPS, SECURITY, WEBSITE } from '../lib/store/sidebar-fixture';
import { Store } from '../lib/store/store';
import { toast } from '../lib/toast';
import { fakeEngine, OFFLINE, renderPicker } from './issue-picker-testing';
import { useMoveIssue } from './move-issue-dialog';
import { projectSections } from './project-sections';

vi.mock('../lib/toast', () => ({ toast: vi.fn() }));
vi.mock('../lib/report-error', () => ({ safeReportError: vi.fn() }));

/** The screens list these in a menu or the command menu; this is the smallest caller of the same two parts. */
function MoveProject({ issueId }: { issueId: string }) {
  const { targets, canEdit, online, request, dialog } = useMoveIssue(issueId);
  return (
    <>
      {projectSections(targets, online).map((section) => (
        <fieldset key={section.id}>
          <legend>{section.label}</legend>
          {section.items.map((item) => (
            <button
              key={item.value}
              type="button"
              disabled={!canEdit || item.disabled}
              onClick={() => request(item.value)}
            >
              {item.label}
            </button>
          ))}
        </fieldset>
      ))}
      {dialog}
    </>
  );
}

const show = (options?: Parameters<typeof renderPicker>[1]) =>
  renderPicker((issueId) => <MoveProject issueId={issueId} />, options);
const project = (name: string) => screen.getByRole('button', { name });
const projects = () => screen.queryAllByRole('button').map((button) => button.textContent);

describe('moving an issue to another project', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(cleanup);

  it('lists the projects an owner sees across teams, grouped by team, without the issue’s own project', () => {
    show();
    expect(projects()).toEqual(['Mobile', 'Ops', 'Security', 'Website']);
    expect(screen.getAllByRole('group').length).toBe(2);
    expect(screen.queryByRole('button', { name: 'Triage' })).toBeNull();
    // The archived project has no place here.
    expect(screen.queryByRole('button', { name: 'Old' })).toBeNull();
  });

  it('lists only the projects a member can see', () => {
    show({ userId: BEN });
    // Ops is private and Ben is not in it; Mobile is in a team he is not in.
    expect(projects()).toEqual(['Security', 'Website']);
    expect(APPS).toBeTruthy();
  });

  it('names the team when two projects share a name', () => {
    const store = new Store();
    store.batch((tx) => {
      tx.replaceConfirmed({
        ...issueRows,
        project: issueRows.project.map((p) => (p.id === APPS ? { ...p, name: 'Website' } : p)),
      });
      tx.setStatus('ready');
    });
    show({ store });
    expect(projects()).toEqual(['Website (Apps)', 'Ops', 'Security', 'Website (Web)']);
  });

  it('asks before moving', async () => {
    const fake = fakeEngine({ status: 'applied', result: { number: 7 } });
    const { user } = show({ engine: fake.engine });
    await user.click(project('Website'));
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
    const { user } = show({ engine: fake.engine });
    await user.click(project('Security'));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(fake.mutate).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says who will be unassigned when the assignee cannot see the target (D9)', async () => {
    const { user } = show();
    // Ben is the assignee; Ops is private and he is not in it.
    await user.click(project('Ops'));
    const dialog = await screen.findByRole('dialog', { name: 'Move WEB-42 to Ops?' });
    expect(dialog.textContent).toContain('Ben will be unassigned.');
    expect(OPS).toBeTruthy();
  });

  it('keeps the assignee when they can see the target', async () => {
    const { user } = show();
    await user.click(project('Security'));
    const dialog = await screen.findByRole('dialog', { name: 'Move WEB-42 to Security?' });
    expect(dialog.textContent).not.toContain('unassigned');
    expect(SECURITY).toBeTruthy();
  });

  it.each(['offline', 'error'] as const)('is online-only: every row is disabled while sync is %s', (state) => {
    const fake = fakeEngine(undefined, { ...OFFLINE, state });
    show({ engine: fake.engine });
    for (const button of screen.getAllByRole('button')) expect(button.hasAttribute('disabled')).toBe(true);
    expect(fake.mutate).not.toHaveBeenCalled();
  });

  it('moves nothing while sync is not running', () => {
    show({ engine: null });
    for (const button of screen.getAllByRole('button')) expect(button.hasAttribute('disabled')).toBe(true);
  });
});
