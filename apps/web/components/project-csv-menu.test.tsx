// @vitest-environment jsdom
/** "Export as CSV" and "Import CSV" of a project (#712), on the real sync engine and the fake server. */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { DEFAULT_DISPLAY_OPTIONS } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFreshIndexedDb, WEB } from '../lib/local-db/testing';
import { BUG, issueRows } from '../lib/store/issue-fixture';
import { clearToasts, getToasts } from '../lib/toast';
import { closeEngines, issue, openBulk } from './bulk-testing';
import { ProjectCsvMenu } from './project-csv-menu';

vi.mock('next/navigation', () => ({
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/acme',
}));

const project = issueRows.project.find((row) => row.id === WEB) as (typeof issueRows.project)[number];
const open = (archived = false) =>
  openBulk(
    [issue(1)],
    <ProjectCsvMenu
      project={{ ...project, archived_at: archived ? '2026-12-01T08:00:00.000Z' : null }}
      view={{
        scope: { projectId: WEB },
        options: DEFAULT_DISPLAY_OPTIONS,
        filters: { match: 'all', conditions: [] } as never,
      }}
    />,
  );

type User = Awaited<ReturnType<typeof open>>['user'];
async function choose(user: User, item: string) {
  await user.click(screen.getByRole('button', { name: 'Project menu' }));
  await user.click(await screen.findByRole('menuitem', { name: item }));
}
const toasts = () => getToasts().map((toast) => toast.text);

beforeEach(() => {
  useFreshIndexedDb();
  window.localStorage.clear();
});
afterEach(() => {
  closeEngines();
  cleanup();
  clearToasts();
  vi.restoreAllMocks();
});

describe('the project’s CSV menu', () => {
  it('saves the listed issues as a file', async () => {
    const saved: { name: string; blob: Blob }[] = [];
    let blob: Blob | undefined;
    URL.createObjectURL = vi.fn((made: Blob) => {
      blob = made;
      return 'blob:x';
    }) as never;
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      saved.push({ name: this.download, blob: blob as Blob });
    });
    const { user } = await open();
    await choose(user, 'Export as CSV');
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]?.name).toMatch(/^web-issues-\d{4}-\d\d-\d\d\.csv$/);
    expect(await saved[0]?.blob.text()).toContain('"WEB-1","Task 1"');
    expect(toasts()).toContain('Exported 1 issue');
  });

  it('imports a file: shows what it will make, then sends it as ordinary mutations', async () => {
    const { user, store, server } = await open();
    await choose(user, 'Import CSV');
    const dialog = within(await screen.findByRole('dialog', { name: 'Import CSV' }));
    const text = 'Title,Status,Labels,Assignee\nFrom a file,Doing,"Bug, Fresh",Nobody\n,Done,,';
    await user.upload(dialog.getByLabelText('CSV file'), new File([text], 'board.csv', { type: 'text/csv' }));
    expect(await dialog.findByText('1 issue and 1 new label will be made.')).toBeDefined();
    expect(dialog.getByText('1 row without a title is skipped.')).toBeDefined();
    expect(dialog.getByText('1 assignee is not in this project: unassigned.')).toBeDefined();
    await user.selectOptions(dialog.getByLabelText('Doing'), 'in_review');
    await user.click(dialog.getByRole('button', { name: 'Import 1 issue' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(server.requests).toHaveLength(1));
    expect(server.requests[0]).toHaveLength(2);
    const made = [...store.rows('issue')].find((row) => row.title === 'From a file');
    expect(made).toMatchObject({ project_id: WEB, status: 'in_review' });
    expect([...store.rows('issue_label')].some((link) => link.issue_id === made?.id && link.label_id === BUG)).toBe(
      true,
    );
    expect(toasts()).toContain('Imported 1 issue');
  });

  it('says why a file cannot be read, and makes nothing', async () => {
    const { user } = await open();
    await choose(user, 'Import CSV');
    const dialog = within(await screen.findByRole('dialog', { name: 'Import CSV' }));
    await user.upload(dialog.getByLabelText('CSV file'), new File(['Title\n"open'], 'x.csv', { type: 'text/csv' }));
    expect(await dialog.findByText(/never closed/)).toBeDefined();
    expect(dialog.getByRole('button', { name: 'Import' }).getAttribute('aria-disabled')).toBe('true');
  });

  it('offers no import in an archived project', async () => {
    const { user } = await open(true);
    await user.click(screen.getByRole('button', { name: 'Project menu' }));
    expect(await screen.findByRole('menuitem', { name: 'Export as CSV' })).toBeDefined();
    expect(screen.queryByRole('menuitem', { name: 'Import CSV' })).toBeNull();
  });
});
