'use client';

import type { TrashedIssue } from '@thrustq/shared';
import { useCallback, useEffect, useState } from 'react';
import { announce } from '../lib/announce';
import { fetchTrash, trashNote } from '../lib/issue/trash';
import { useIssueMutation } from '../lib/issue/use-issue-mutation';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import { Button } from './button';
import { EmptyState } from './empty-state';
import { KeptIssueRow } from './kept-issue-row';
import { KeptIssuesHeader } from './kept-issues-header';
import { ShellContent } from './shell-content';
import { SkeletonList } from './skeleton-list';

type Trash =
  | { kind: 'loading' }
  | { kind: 'offline' }
  | { kind: 'error' }
  | { kind: 'ready'; items: TrashedIssue[]; cursor: string | null };

/**
 * The deleted issues that can still be restored (#697), the last deleted first, with who deleted each and how long it
 * has. They are not in the local copy, so the list comes from the API and restoring needs a connection.
 */
export function TrashView({ workspace }: { workspace: string }) {
  const workspaceId = useSyncIdentity()?.workspaceId;
  const { canEdit, online, mutate } = useIssueMutation();
  const needsConnection = useNeedsConnectionText();
  // A deletion made just now is in the trash once it is pushed: the list is read again then.
  const pushed = useSyncStatus().pending === 0;
  const [trash, setTrash] = useState<Trash>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `pushed`, `online` and `attempt` say when to read again.
  useEffect(() => {
    if (!workspaceId) return;
    const controller = new AbortController();
    void fetchTrash(workspaceId, null, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      setTrash(
        result.ok
          ? { kind: 'ready', items: result.page.items, cursor: result.page.next_cursor }
          : { kind: result.offline ? 'offline' : 'error' },
      );
    });
    return () => controller.abort();
  }, [workspaceId, pushed, online, attempt]);

  const more = useCallback(async () => {
    if (!workspaceId || trash.kind !== 'ready' || trash.cursor === null) return;
    const result = await fetchTrash(workspaceId, trash.cursor);
    if (!result.ok) {
      toast('Couldn’t load more of the trash. Try again.');
      return;
    }
    setTrash((current) =>
      current.kind === 'ready'
        ? { kind: 'ready', items: [...current.items, ...result.page.items], cursor: result.page.next_cursor }
        : current,
    );
  }, [workspaceId, trash]);

  const restore = async (issue: TrashedIssue) => {
    const handle = await mutate('issue.restore', { issue_id: issue.id });
    const outcome = await handle?.settled;
    // A refusal is told by the engine's own notice.
    if (outcome?.status !== 'applied') return;
    announce(`${issue.key} restored`);
    toast(`${issue.key} restored.`);
    setTrash((current) =>
      current.kind === 'ready' ? { ...current, items: current.items.filter((item) => item.id !== issue.id) } : current,
    );
  };

  const unavailable = !canEdit || !online;
  return (
    <>
      <KeptIssuesHeader workspace={workspace} page="trash" />
      <ShellContent>
        {trash.kind === 'loading' ? (
          <SkeletonList />
        ) : trash.kind === 'offline' ? (
          <EmptyState kind="offline" />
        ) : trash.kind === 'error' ? (
          <EmptyState kind="load-error" action="Try again" onReload={() => setAttempt((n) => n + 1)} />
        ) : trash.items.length === 0 ? (
          <EmptyState kind="trash" />
        ) : (
          <div className="flex flex-col gap-8 p-8">
            <ul aria-label="Deleted issues" className="flex flex-col">
              {trash.items.map((issue) => (
                <KeptIssueRow
                  key={issue.id}
                  issueKey={issue.key}
                  title={issue.title}
                  issue={{ project_id: issue.project.id, status: issue.status, status_id: issue.status_id }}
                  note={trashNote(issue)}
                  action={
                    <Button
                      variant="secondary"
                      size="small"
                      aria-label={`Restore ${issue.key}`}
                      aria-disabled={unavailable || undefined}
                      title={unavailable ? needsConnection : undefined}
                      onClick={() => {
                        if (!unavailable) void restore(issue);
                      }}
                    >
                      Restore
                    </Button>
                  }
                />
              ))}
            </ul>
            {trash.cursor !== null && (
              <Button variant="secondary" className="self-center" onClick={() => void more()}>
                Show more
              </Button>
            )}
          </div>
        )}
      </ShellContent>
    </>
  );
}
