// @vitest-environment jsdom
/** "Export as CSV" and "Import CSV" of a project (#712), on the real sync engine and the fake server. */
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { DEFAULT_DISPLAY_OPTIONS } from '@thrustq/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFreshIndexedDb, WEB } from '../lib/local-db/testing';
import { BUG, issueRows } from '../lib/store/issue-fixture';
import { chooseOption } from '../lib/testing/fields';
import { clearToasts, getToasts } from '../lib/toast';
import { closeEngines, issue, openBulk } from './bulk-testing';
import { ListCsvMenu, ProjectCsvMenu } from './project-csv-menu';
import { ViewDialogs } from './view-dialogs';

vi.mock('next/navigation', () => ({
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/acme',
}));

const project = issueRows.project.find((row) => row.id === WEB) as (typeof issueRows.project)[number];
const open = (archived = false, online = true) =>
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
    { online },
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

/** The input inside the library's drop area. */
const fileInput = (dialog: { getByLabelText: (name: string) => HTMLElement }) =>
  dialog.getByLabelText('CSV file').querySelector('input[type="file"]') as HTMLInputElement;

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
    await user.upload(fileInput(dialog), new File([text], 'board.csv', { type: 'text/csv' }));
    expect(await dialog.findByText('1 issue and 1 new label will be made.')).toBeDefined();
    expect(dialog.getByText('1 row without a title is skipped.')).toBeDefined();
    expect(dialog.getByText('1 assignee is not in this project: unassigned.')).toBeDefined();
    await chooseOption(user, dialog.getByRole('combobox', { name: 'Doing' }), 'In Review');
    await user.click(dialog.getByRole('button', { name: 'Import 1 issue' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // The new label first, then the issue.
    await waitFor(() => expect(server.requests.map((request) => request.length)).toEqual([1, 1]));
    const made = [...store.rows('issue')].find((row) => row.title === 'From a file');
    expect(made).toMatchObject({ project_id: WEB, status: 'in_review' });
    expect([...store.rows('issue_label')].some((link) => link.issue_id === made?.id && link.label_id === BUG)).toBe(
      true,
    );
    expect(toasts()).toContain('Imported 1 issue');
  });

  it('skips a row that is an issue of the project already, unless asked for', async () => {
    const { user } = await open();
    await choose(user, 'Import CSV');
    const dialog = within(await screen.findByRole('dialog', { name: 'Import CSV' }));
    await user.upload(fileInput(dialog), new File(['Title\nTask 1'], 'x.csv', { type: 'text/csv' }));
    expect(await dialog.findByText('1 row is in this project already and skipped.')).toBeDefined();
    expect(dialog.getByRole('button', { name: 'Import' }).getAttribute('aria-disabled')).toBe('true');
    await user.click(dialog.getByRole('checkbox', { name: 'Import them again' }));
    expect(dialog.getByRole('button', { name: 'Import 1 issue' }).getAttribute('aria-disabled')).toBeNull();
  });

  it('only exports on a list that is no one project’s (#776)', async () => {
    const { user } = await openBulk(
      [issue(1)],
      <ListCsvMenu
        name="my-issues"
        view={{
          scope: { projectId: WEB },
          options: DEFAULT_DISPLAY_OPTIONS,
          filters: { match: 'all', conditions: [] } as never,
        }}
      />,
      { online: true },
    );
    await user.click(screen.getByRole('button', { name: 'Page menu' }));
    expect(await screen.findByRole('menuitem', { name: 'Export as CSV' })).toBeDefined();
    expect(screen.queryByRole('menuitem', { name: 'Import CSV' })).toBeNull();
  });

  it('saves a view of what is on screen, with no filter set, grouping and layout included', async () => {
    const { user, store } = await openBulk(
      [issue(1)],
      <>
        <ProjectCsvMenu
          project={project}
          view={{
            scope: { projectId: WEB },
            options: { ...DEFAULT_DISPLAY_OPTIONS, group_by: 'assignee' },
            filters: { match: 'all', conditions: [] } as never,
          }}
          saveAs={{ target: { scope: 'project', projectId: WEB }, layout: 'board' }}
        />
        <ViewDialogs workspace="acme" />
      </>,
      { online: true },
    );
    await choose(user, 'Save view');
    const dialog = within(await screen.findByRole('dialog', { name: 'Save view' }));
    await user.type(dialog.getByRole('textbox', { name: 'Name' }), 'By person{Enter}');
    await waitFor(() => expect([...store.rows('saved_view')]).toHaveLength(1));
    expect([...store.rows('saved_view')][0]).toMatchObject({
      name: 'By person',
      scope: 'project',
      project_id: WEB,
      layout: 'board',
      display: { group_by: 'assignee' },
    });
  });

  it('says why a file cannot be read, and makes nothing', async () => {
    const { user } = await open();
    await choose(user, 'Import CSV');
    const dialog = within(await screen.findByRole('dialog', { name: 'Import CSV' }));
    await user.upload(fileInput(dialog), new File(['Title\n"open'], 'x.csv', { type: 'text/csv' }));
    expect((await dialog.findAllByText(/never closed/)).length).toBeGreaterThan(0);
    expect(dialog.getByRole('button', { name: 'Import' }).getAttribute('aria-disabled')).toBe('true');
  });

  const upload = async (user: User, content: BlobPart) => {
    await choose(user, 'Import CSV');
    const dialog = within(await screen.findByRole('dialog', { name: 'Import CSV' }));
    await user.upload(fileInput(dialog), new File([content], 'x.csv', { type: 'text/csv' }));
    return dialog;
  };

  it('refuses a file that is not UTF-8 instead of mangling its letters', async () => {
    const { user } = await open();
    // "Title\nZ\xF3" as Excel writes it in Windows-1250.
    const dialog = await upload(user, new Uint8Array([84, 105, 116, 108, 101, 10, 90, 0xf3]));
    expect((await dialog.findAllByText(/CSV UTF-8/)).length).toBeGreaterThan(0);
    expect(dialog.getByRole('button', { name: 'Import' }).getAttribute('aria-disabled')).toBe('true');
  });

  it('makes no issue when a new label is refused', async () => {
    const { user, store, server } = await open();
    const send = server.send;
    server.send = async (request, signal) => {
      for (const { mutation_id, name } of request.mutations) {
        if (name === 'label.create') server.rejectWith.set(mutation_id, 'label_name_taken');
      }
      return send(request, signal);
    };
    const dialog = await upload(user, 'Title,Labels\nFrom a file,Fresh');
    await user.click(await dialog.findByRole('button', { name: 'Import 1 issue' }));

    expect((await dialog.findAllByText(/label couldn’t be made/)).length).toBeGreaterThan(0);
    // The label only.
    expect(server.requests.flat()).toHaveLength(1);
    expect([...store.rows('issue')].map((row) => row.title)).toEqual(['Task 1']);
  });

  it('needs a connection only when the import makes new labels', async () => {
    const { user } = await open(false, false);
    const dialog = await upload(user, 'Title,Labels\nFrom a file,Fresh');
    expect(await dialog.findByText(/need a connection/)).toBeDefined();
    const button = dialog.getByRole('button', { name: 'Import 1 issue' });
    expect(button.getAttribute('aria-disabled')).toBe('true');

    await chooseOption(user, dialog.getByRole('combobox', { name: 'Labels' }), 'Not in the file');
    expect(button.getAttribute('aria-disabled')).toBeNull();
  });

  it('offers no import in an archived project', async () => {
    const { user } = await open(true);
    await user.click(screen.getByRole('button', { name: 'Project menu' }));
    expect(await screen.findByRole('menuitem', { name: 'Export as CSV' })).toBeDefined();
    expect(screen.queryByRole('menuitem', { name: 'Import CSV' })).toBeNull();
  });
});
