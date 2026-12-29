// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { id, rows, WEB } from '../lib/local-db/testing';
import { StoreProvider, useRow } from '../lib/store/hooks';
import { ANA, BEN, CAL, OPS, sidebarRows, sidebarStore, TEAM, WORKSPACE } from '../lib/store/sidebar-fixture';
import { SyncEngineProvider, SyncIdentityProvider } from '../lib/sync/provider';
import { DocumentBody } from './document-body';
import { DocumentsView } from './documents-view';
import { fakeEngine } from './issue-picker-testing';

vi.mock('../lib/document/api', () => ({
  fetchVersions: async () => ({
    ok: true,
    data: {
      versions: [{ id: 'v1', authorId: null, createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z' }],
    },
  }),
  fetchVersion: async () => ({ ok: true, data: { title: 'Guide', content: 'An older text.' } }),
  fetchDocumentTrash: async () => ({
    ok: true,
    data: {
      items: [{ id: 'd9', title: 'Old notes', deletedAt: '2026-12-01T10:00:00Z', deletedById: null, children: 0 }],
    },
  }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/acme/documents',
  useSearchParams: () => new URLSearchParams(),
}));

const GUIDE = id('d1');
const CHAPTER = id('d2');
const SECRET = id('d3');
const COMMENT = id('e1');

const documents = {
  ...sidebarRows,
  document: [
    rows.document(GUIDE, { project_id: WEB, title: 'Guide', content: 'Read this first.', content_version: 2 }),
    rows.document(CHAPTER, { project_id: WEB, parent_id: GUIDE, title: 'Chapter one' }),
    // A private project Ben is not in: the copy holds it here, the page must not list it.
    rows.document(SECRET, { project_id: OPS, title: 'Ops secrets' }),
    rows.document(id('d4'), { team_id: TEAM, title: 'Team notes' }),
    rows.document(id('d5'), { title: 'Handbook' }),
  ],
  document_comment: [{ ...rows.documentComment(COMMENT, GUIDE), body: 'Looks right to me.' }],
};

function Body({ documentId = GUIDE }: { documentId?: string }) {
  const document = useRow('document', documentId);
  return document ? <DocumentBody workspace="acme" document={document} /> : null;
}

function show(ui: React.ReactElement, userId = BEN, data: Parameters<typeof sidebarStore>[0] = documents) {
  const store = sidebarStore(data);
  const fake = fakeEngine();
  const user = userEvent.setup();
  render(
    <StoreProvider store={store}>
      <SyncIdentityProvider value={{ userId, workspaceId: WORKSPACE }}>
        <SyncEngineProvider value={fake.engine}>{ui}</SyncEngineProvider>
      </SyncIdentityProvider>
    </StoreProvider>,
  );
  return { ...fake, user };
}

const links = (section: string) =>
  within(screen.getByRole('list', { name: section }))
    .getAllByRole('link')
    .map((link) => link.textContent);

afterEach(cleanup);

describe('the documents page (#710)', () => {
  it('lists what the person sees, by place, each as a tree', () => {
    show(<DocumentsView workspace="acme" />);
    expect(links('Workspace documents')).toEqual(['Handbook']);
    expect(links('Web documents')).toEqual(['Team notes']);
    expect(links('Triage documents')).toEqual(['Guide', 'Chapter one, level 2']);
    expect(screen.queryByText('Ops secrets')).toBeNull();
  });

  it('heads each place with its name and how many it holds', () => {
    show(<DocumentsView workspace="acme" />);
    const headings = screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent);
    expect(headings).toEqual(['Workspace 1', 'Web 1', 'Triage 2']);
  });

  it('lists only the workspace’s for a member in no team', () => {
    show(<DocumentsView workspace="acme" />, CAL);
    expect(links('Workspace documents')).toEqual(['Handbook']);
    expect(screen.queryByText('Team notes')).toBeNull();
    expect(screen.queryByText('Guide')).toBeNull();
  });

  it('lists no workspace document for a guest, and offers no new one there', async () => {
    const guest = documents.workspace_member.map((row) =>
      row.user_id === BEN ? { ...row, role: 'guest' as const } : row,
    );
    const { user } = show(<DocumentsView workspace="acme" />, BEN, { ...documents, workspace_member: guest });
    expect(links('Web documents')).toEqual(['Team notes']);
    expect(screen.queryByText('Handbook')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'New document' }));
    expect(await screen.findByRole('menuitem', { name: 'Web' })).toBeDefined();
    expect(screen.queryByRole('menuitem', { name: 'Workspace' })).toBeNull();
  });

  it('lists a public team’s documents for a member who is not in it', () => {
    const team = documents.team.map((row) => (row.id === TEAM ? { ...row, access: 'public' as const } : row));
    show(<DocumentsView workspace="acme" />, CAL, { ...documents, team });
    expect(links('Web documents')).toEqual(['Team notes']);
  });
});

describe('a document (#710)', () => {
  it('shows its title, text, sub-documents and comments', async () => {
    show(<Body />);
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveProperty('value', 'Guide');
    expect(await screen.findByText('Read this first.')).toBeDefined();
    expect(links('Sub-documents')).toEqual(['Chapter one']);
    expect(screen.getByRole('article', { name: 'Comment by Ana' }).textContent).toContain('Looks right to me.');
  });

  it('renames with the title the person replaced', async () => {
    const { user, mutate } = show(<Body />);
    const title = screen.getByRole('textbox', { name: 'Title' });
    await user.clear(title);
    await user.type(title, 'Handbook two{Enter}');
    expect(mutate).toHaveBeenCalledWith('document.set_title', {
      document_id: GUIDE,
      title: 'Handbook two',
      base_title: 'Guide',
    });
  });

  it('takes an icon, a color and reactions of its own', async () => {
    const { user, mutate } = show(<Body />);
    await user.click(screen.getByRole('button', { name: 'Change icon and color' }));
    await user.click(await screen.findByRole('button', { name: 'Rocket' }));
    expect(mutate).toHaveBeenLastCalledWith('document.set_appearance', { document_id: GUIDE, icon: 'rocket' });
    await user.click(screen.getByRole('button', { name: 'Blue' }));
    expect(mutate).toHaveBeenLastCalledWith('document.set_appearance', { document_id: GUIDE, color: 'blue' });
    await user.keyboard('{Escape}');

    // The document's own button comes before the comment's.
    await user.click(screen.getAllByRole('button', { name: 'Add reaction' })[0] as HTMLElement);
    await user.click(await screen.findByRole('button', { name: 'React with 👍' }));
    expect(mutate).toHaveBeenLastCalledWith('document.react', { document_id: GUIDE, emoji: '👍', reacted: true });
  });

  it('saves the text against the version it was written on', async () => {
    const { user, mutate } = show(<Body />);
    await user.click(screen.getByRole('button', { name: 'Edit text' }));
    await user.type(screen.getByRole('textbox', { name: 'Text' }), ' Twice.');
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(mutate).toHaveBeenCalledWith(
        'document.set_content',
        { document_id: GUIDE, content: 'Read this first. Twice.', base_version: 2 },
        { over: 'Read this first.' },
      ),
    );
  });

  it('posts a comment on the document', async () => {
    const { user, mutate } = show(<Body />);
    await user.type(screen.getByRole('textbox', { name: 'Add a comment' }), 'Ship it');
    await user.click(screen.getByRole('button', { name: 'Comment' }));
    expect(mutate).toHaveBeenCalledWith(
      'document_comment.create',
      expect.objectContaining({ document_id: GUIDE, body: 'Ship it' }),
    );
  });

  it('opens and closes what a version says, then the history', async () => {
    const { user } = show(<Body />);
    await user.click(screen.getByRole('button', { name: 'Document actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Version history…' }));
    const versions = await screen.findByRole('list', { name: 'Versions' });
    const version = within(versions).getByRole('button', { name: /Unknown member/ });
    await user.click(version);
    expect(await screen.findByText('An older text.')).toBeDefined();
    await user.click(version);
    await waitFor(() => expect(screen.queryByText('An older text.')).toBeNull());
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('deletes after asking, and says what goes with it', async () => {
    const { user, mutate } = show(<Body />, ANA);
    await user.click(screen.getByRole('button', { name: 'Document actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete…' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('the document under it');
    await user.click(within(dialog).getByRole('button', { name: 'Delete document' }));
    expect(mutate).toHaveBeenCalledWith('document.delete', { document_id: GUIDE });
  });
});

describe('the deleted documents', () => {
  it('takes a restored one off the list', async () => {
    const { user, mutate } = show(<DocumentsView workspace="acme" />);
    mutate.mockResolvedValue({ settled: Promise.resolve({ status: 'applied' }) } as never);
    await user.click(screen.getByRole('button', { name: 'Deleted' }));
    await user.click(await screen.findByRole('button', { name: 'Restore Old notes' }));
    expect(mutate).toHaveBeenCalledWith('document.restore', { document_id: 'd9' });
    expect(await screen.findByText('“Old notes” restored.')).toBeDefined();
    expect(await screen.findByText('Nothing was deleted.')).toBeDefined();
    expect(screen.queryByText('Old notes')).toBeNull();
  });
});

describe('following a document and document templates (#810)', () => {
  const MEETING = id('f1');
  const RETRO = id('f2');
  const withTemplates = {
    ...documents,
    document_template: [
      rows.documentTemplate(MEETING, { team_id: TEAM, name: 'Meeting', title: 'Minutes', content: '## Agenda' }),
      rows.documentTemplate(RETRO, { name: 'Retro' }),
    ],
  };

  it('subscribes a person who neither wrote nor commented', async () => {
    const { user, mutate } = show(<Body />);
    await user.click(screen.getByRole('button', { name: 'Document actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Subscribe' }));
    expect(mutate).toHaveBeenCalledWith('document.subscribe', { document_id: GUIDE });
  });

  it('unsubscribes the one who made it', async () => {
    const { user, mutate } = show(<Body />, ANA);
    await user.click(screen.getByRole('button', { name: 'Document actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Unsubscribe' }));
    expect(mutate).toHaveBeenCalledWith('document.unsubscribe', { document_id: GUIDE });
  });

  it('starts an empty document from a template of its team or the workspace', async () => {
    const { user, mutate } = show(<Body documentId={CHAPTER} />, BEN, withTemplates);
    await user.click(await screen.findByRole('button', { name: 'Meeting' }));
    expect(screen.getByRole('button', { name: 'Retro' })).toBeDefined();
    expect(mutate).toHaveBeenCalledWith('document.set_content', {
      document_id: CHAPTER,
      content: '## Agenda',
      base_version: 0,
    });
  });

  it('leaves alone the icon a template has none of', async () => {
    const { user, mutate } = show(<Body documentId={CHAPTER} />, BEN, {
      ...documents,
      document_template: [rows.documentTemplate(MEETING, { name: 'Meeting', content: '## Agenda', color: 'blue' })],
    });
    await user.click(await screen.findByRole('button', { name: 'Meeting' }));
    expect(mutate).toHaveBeenLastCalledWith('document.set_appearance', { document_id: CHAPTER, color: 'blue' });
  });

  it('saves a document as a template of its team', async () => {
    const { user, mutate } = show(<Body />);
    await user.click(screen.getByRole('button', { name: 'Document actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Save as template…' }));
    await user.click(await screen.findByRole('button', { name: 'Save template' }));
    expect(mutate).toHaveBeenCalledWith(
      'document_template.create',
      expect.objectContaining({ team_id: TEAM, name: 'Guide', title: 'Guide', content: 'Read this first.' }),
    );
  });

  it('changes and deletes templates, the workspace’s only for an admin', async () => {
    const { user, mutate } = show(<DocumentsView workspace="acme" />, BEN, withTemplates);
    await user.click(screen.getByRole('button', { name: 'Templates' }));
    await user.click(await screen.findByRole('button', { name: 'Edit Meeting' }));
    const name = screen.getByRole('textbox', { name: 'Name' });
    await user.clear(name);
    await user.type(name, 'Weekly');
    expect(screen.queryByRole('button', { name: 'Delete Retro' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(mutate).toHaveBeenCalledWith(
      'document_template.update',
      expect.objectContaining({ template_id: MEETING, name: 'Weekly', content: '## Agenda' }),
    );
    await user.click(await screen.findByRole('button', { name: 'Delete Meeting' }));
    await user.click(screen.getByRole('button', { name: 'Delete “Meeting”' }));
    expect(mutate).toHaveBeenCalledWith('document_template.delete', { template_id: MEETING });
  });
});
