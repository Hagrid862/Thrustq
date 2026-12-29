'use client';

import { attachmentPath, type WorkspaceFile, type WorkspaceFilePage } from '@thrustq/shared';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api/client';
import { ApiRequestError } from '../lib/api/error';
import { cx } from '../lib/cx';
import { UNTITLED } from '../lib/document/documents';
import { useListMotion } from '../lib/list/use-list-motion';
import { routes } from '../lib/routes';
import { toast } from '../lib/toast';
import { useFocusAfterRemoval } from '../lib/use-focus-after-removal';
import { useKeptDialog } from '../lib/use-kept-dialog';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { arrival, settingsRow } from './settings-section';
import { SkeletonList } from './skeleton-list';

/** `1.4 MB`, `812 KB`: what a file or all of them take. */
export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/** What the file is on, as the list names it: an issue's key or a document's title. */
function placeOf(workspace: string, { issue, document }: WorkspaceFile) {
  if (issue) return { name: issue.key, title: issue.title, href: routes.issue(workspace, issue.key) };
  if (!document) return null;
  const name = document.title.trim() || UNTITLED;
  return { name, title: name, href: routes.document(workspace, document.id) };
}

type State = { kind: 'loading' } | { kind: 'error'; offline: boolean } | ({ kind: 'ready' } & WorkspaceFilePage);

const fetchFiles = (workspaceId: string, cursor: string | null) =>
  api('get', '/api/workspaces/{workspaceId}/attachments', {
    path: { workspaceId },
    query: cursor === null ? {} : { cursor },
  }) as Promise<WorkspaceFilePage>;

const failure = (error: unknown): State => ({
  kind: 'error',
  offline: error instanceof ApiRequestError && error.code === 'network_error',
});

/**
 * The files of the workspace, for an owner (#776): what takes up the room, which ones no text links to any more, and
 * the way to delete one. Read from the server, so it needs a connection; loaded when the owner asks for it.
 */
export function WorkspaceFiles({ workspaceId, workspace }: { workspaceId: string; workspace: string }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [deleting, setDeleting] = useState<WorkspaceFile | null>(null);
  const dialog = useKeptDialog(deleting);
  const list = useRef<HTMLDivElement>(null);
  const ids = state.kind === 'ready' ? state.items.map((file) => file.id) : null;
  useListMotion(list, ids);
  const rows = useFocusAfterRemoval(ids);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` says when to read again.
  useEffect(() => {
    let current = true;
    fetchFiles(workspaceId, null)
      .then((page) => current && setState({ kind: 'ready', ...page }))
      .catch((error) => current && setState(failure(error)));
    return () => {
      current = false;
    };
  }, [workspaceId, attempt]);

  const more = useCallback(async () => {
    if (state.kind !== 'ready' || state.next_cursor === null) return;
    try {
      const page = await fetchFiles(workspaceId, state.next_cursor);
      setState({ kind: 'ready', ...page, items: [...state.items, ...page.items] });
    } catch {
      toast('Couldn’t load more files. Try again.');
    }
  }, [workspaceId, state]);

  const remove = async (file: WorkspaceFile) => {
    try {
      await api('delete', '/api/attachments/{attachmentId}', { path: { attachmentId: file.id } });
    } catch (error) {
      const archived = error instanceof ApiRequestError && error.code === 'conflict';
      toast(archived ? 'The project is archived, so the file stays.' : 'Couldn’t delete the file. Try again.');
      return;
    }
    toast(`“${file.name}” deleted.`);
    setState((now) =>
      now.kind === 'ready' ? { ...now, items: now.items.filter((item) => item.id !== file.id) } : now,
    );
  };

  if (state.kind === 'loading') return <SkeletonList />;
  if (state.kind === 'error') {
    return (
      <div className={cx(arrival, 'flex items-center gap-3')}>
        <p role="alert" className="m-0 text-small text-text-secondary">
          {state.offline ? 'Connect to the internet to see the files.' : 'Couldn’t load the files.'}
        </p>
        <Button variant="secondary" size="small" onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </Button>
      </div>
    );
  }
  const target = dialog.target;
  return (
    <div className={cx(arrival, 'flex flex-col gap-2')}>
      <p className="m-0 text-small text-text-tertiary">
        {fileSize(state.used_bytes)} of {fileSize(state.limit_bytes)} used.
      </p>
      {/* The box stays when the last row goes, so that row can fade out. */}
      <div ref={list} className="relative -mx-2">
        {state.items.length === 0 ? (
          <p className={cx(arrival, 'm-0 px-2 text-small text-text-secondary')}>
            No files are attached to anything you can see.
          </p>
        ) : (
          <ul aria-label="Files" onFocus={rows.onFocus} className="m-0 flex list-none flex-col p-0">
            {state.items.map((file) => {
              const place = placeOf(workspace, file);
              return (
                <li key={file.id} data-row={file.id} data-motion-key={file.id} className={cx(settingsRow, 'py-1')}>
                  <div className="flex min-w-0 flex-1 flex-col">
                    <a
                      href={attachmentPath(file.id)}
                      target="_blank"
                      rel="noreferrer"
                      className="truncate rounded-xs text-body text-text-primary underline-offset-2 hover:underline"
                    >
                      {file.name}
                    </a>
                    <span className="truncate text-small text-text-tertiary">
                      {fileSize(file.size)} · {file.uploader.name ?? 'Someone'} ·{' '}
                      {new Date(file.created_at).toLocaleDateString()} ·{' '}
                      {place && (
                        <Link href={place.href} title={place.title} className="underline-offset-2 hover:underline">
                          {place.name}
                        </Link>
                      )}
                      {!file.linked && ' · Not linked in any text'}
                    </span>
                  </div>
                  <Button
                    variant="danger-text"
                    size="small"
                    aria-haspopup="dialog"
                    aria-label={`Delete ${file.name}`}
                    onClick={() => setDeleting(file)}
                  >
                    Delete
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {state.next_cursor !== null && (
        <Button variant="secondary" className="self-start" onClick={() => void more()}>
          Show more
        </Button>
      )}
      <ConfirmDialog
        open={dialog.open}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        tone="danger"
        title={`Delete “${target?.name}”?`}
        confirmLabel="Delete file"
        onConfirm={() => (target ? remove(target) : undefined)}
      >
        Links to it in {target ? placeOf(workspace, target)?.name : ''} and elsewhere stop working. This can’t be
        undone.
      </ConfirmDialog>
    </div>
  );
}
