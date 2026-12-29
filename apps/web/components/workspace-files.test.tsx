// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { WorkspaceFile } from '@thrustq/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api/client';
import { ApiRequestError } from '../lib/api/error';
import { fileSize, WorkspaceFiles } from './workspace-files';

vi.mock('../lib/api/client', () => ({ api: vi.fn() }));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));
const { toast } = await import('../lib/toast');

const file = (n: number, more: Partial<WorkspaceFile> = {}): WorkspaceFile => ({
  id: `0190a000-0000-7000-8000-00000000000${n}`,
  name: `file-${n}.pdf`,
  size: 2048,
  contentType: 'application/octet-stream',
  created_at: '2026-12-01T10:00:00.000Z',
  issue: { id: '0190a000-0000-7000-8000-0000000000aa', key: `WEB-${n}`, title: `Issue ${n}` },
  document: null,
  uploader: { id: '0190a000-0000-7000-8000-0000000000bb', name: 'Ana' },
  linked: true,
  ...more,
});

const page = (items: WorkspaceFile[], next_cursor: string | null = null) => ({
  items,
  next_cursor,
  used_bytes: 3 * 1024 * 1024,
  limit_bytes: 1024 * 1024 * 1024,
});

const answers = vi.mocked(api) as unknown as ReturnType<typeof vi.fn>;
const show = () => render(<WorkspaceFiles workspaceId="w1" workspace="acme" />);
const rows = () => within(screen.getByRole('list', { name: 'Files' })).getAllByRole('listitem');

describe('WorkspaceFiles', () => {
  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
  });

  it('lists the files with their issue, what no text links to, and the room used', async () => {
    answers.mockResolvedValueOnce(page([file(1), file(2, { linked: false })]));
    show();
    await screen.findByRole('list', { name: 'Files' });
    expect(screen.getByText('3.0 MB of 1.0 GB used.')).toBeDefined();
    expect(rows()).toHaveLength(2);
    expect(rows()[0]?.textContent).not.toContain('Not linked in any text');
    expect(rows()[1]?.textContent).toContain('Not linked in any text');
    expect(screen.getByRole('link', { name: 'WEB-1' }).getAttribute('href')).toBe('/acme/issue/WEB-1');
  });

  it('names the document of a document’s file, and links to it', async () => {
    const document = { id: '0190a000-0000-7000-8000-0000000000dd', title: 'Launch plan' };
    answers.mockResolvedValueOnce(
      page([file(1, { issue: null, document }), file(2, { issue: null, document: { ...document, title: '' } })]),
    );
    const user = userEvent.setup();
    show();
    const link = await screen.findByRole('link', { name: 'Launch plan' });
    expect(link.getAttribute('href')).toBe(`/acme/documents/${document.id}`);
    expect(screen.getByRole('link', { name: 'Untitled' })).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Delete file-1.pdf' }));
    expect(
      screen.getByText('Links to it in Launch plan and elsewhere stop working. This can’t be undone.'),
    ).toBeDefined();
  });

  it('reads the next page and keeps the first', async () => {
    answers.mockResolvedValueOnce(page([file(1)], 'next')).mockResolvedValueOnce(page([file(2)]));
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('button', { name: 'Show more' }));
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(answers).toHaveBeenLastCalledWith('get', '/api/workspaces/{workspaceId}/attachments', {
      path: { workspaceId: 'w1' },
      query: { cursor: 'next' },
    });
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('deletes a file after asking', async () => {
    answers.mockResolvedValueOnce(page([file(1)])).mockResolvedValueOnce(undefined);
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('button', { name: 'Delete file-1.pdf' }));
    await user.click(screen.getByRole('button', { name: 'Delete file' }));
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Files' })).toBeNull());
    expect(answers).toHaveBeenLastCalledWith('delete', '/api/attachments/{attachmentId}', {
      path: { attachmentId: file(1).id },
    });
    expect(toast).toHaveBeenCalledWith('“file-1.pdf” deleted.');
  });

  it('moves the focus to the next file when one is deleted', async () => {
    answers.mockResolvedValueOnce(page([file(1), file(2)])).mockResolvedValueOnce(undefined);
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole('button', { name: 'Delete file-1.pdf' }));
    await user.click(screen.getByRole('button', { name: 'Delete file' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('link', { name: 'file-2.pdf' })));
  });

  it('says it needs a connection, and tries again', async () => {
    answers
      .mockRejectedValueOnce(new ApiRequestError('offline', { code: 'network_error', status: 0 }))
      .mockResolvedValueOnce(page([]));
    const user = userEvent.setup();
    show();
    expect((await screen.findByRole('alert')).textContent).toBe('Connect to the internet to see the files.');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('No files are attached to anything you can see.');
  });

  it('writes sizes in the unit that fits', () => {
    expect(fileSize(12)).toBe('12 B');
    expect(fileSize(20 * 1024)).toBe('20 KB');
    expect(fileSize(1.5 * 1024 * 1024)).toBe('1.5 MB');
  });
});
