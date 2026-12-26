'use client';

import { IconArrowBackUp, IconDots, IconTrash } from '@tabler/icons-react';
import { TRASH_PURGE_MAX, type TrashedIssue } from '@thrustq/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { announce } from '../lib/announce';
import { issuesText } from '../lib/issue/bulk';
import { fetchTrash, purgeTrash, trashNote } from '../lib/issue/trash';
import { useBulkChange } from '../lib/issue/use-bulk-change';
import { useIssueMutation } from '../lib/issue/use-issue-mutation';
import { useWorkspaceRole } from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import { usePhone } from '../lib/use-phone';
import { Button } from './button';
import { Checkbox } from './checkbox';
import { ConfirmDialog } from './confirm-dialog';
import { EmptyState } from './empty-state';
import { IconButton } from './icon-button';
import { KeptIssueRow } from './kept-issue-row';
import { KeptIssuesHeader } from './kept-issues-header';
import { DropdownMenu } from './menu';
import { ShellContent } from './shell-content';
import { SkeletonList } from './skeleton-list';

type Trash =
  | { kind: 'loading' }
  | { kind: 'offline' }
  | { kind: 'error' }
  | { kind: 'ready'; items: TrashedIssue[]; cursor: string | null };

/** What an owner is about to remove for good: the marked issues, or all of the trash. */
type Purging = { ids: string[] } | 'all';

/**
 * The deleted issues that can still be restored (#697), the last deleted first, with who deleted each and how long it
 * has. They are not in the local copy, so the list comes from the API and restoring needs a connection. Marked issues
 * are restored together; an owner can also remove them, or everything, for good before the 30 days are over (#776).
 */
export function TrashView({ workspace }: { workspace: string }) {
  const identity = useSyncIdentity();
  const workspaceId = identity?.workspaceId;
  const isOwner = useWorkspaceRole(identity?.userId) === 'owner';
  const { canEdit, online, mutate } = useIssueMutation();
  const { run } = useBulkChange();
  const needsConnection = useNeedsConnectionText();
  // A deletion made just now is in the trash once it is pushed: the list is read again then.
  const pushed = useSyncStatus().pending === 0;
  const [trash, setTrash] = useState<Trash>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set());
  const [purging, setPurging] = useState<Purging | null>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const phone = usePhone();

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

  const drop = (ids: ReadonlySet<string>) => {
    setTrash((current) =>
      current.kind === 'ready' ? { ...current, items: current.items.filter((item) => !ids.has(item.id)) } : current,
    );
    setMarked((current) => new Set([...current].filter((id) => !ids.has(id))));
  };

  const restore = async (issue: TrashedIssue) => {
    const handle = await mutate('issue.restore', { issue_id: issue.id });
    const outcome = await handle?.settled;
    // A refusal is told by the engine's own notice.
    if (outcome?.status !== 'applied') return;
    announce(`${issue.key} restored`);
    toast(`${issue.key} restored.`);
    drop(new Set([issue.id]));
  };

  // The rows that are both marked and still listed: one restored elsewhere takes its mark with it.
  const items = trash.kind === 'ready' ? trash.items : [];
  const chosen = items.filter((item) => marked.has(item.id)).map((item) => item.id);

  const restoreChosen = async () => {
    const sent = await run(
      chosen.map((id) => ({ issueId: id, request: { name: 'issue.restore', args: { issue_id: id } } })),
      `${issuesText(chosen.length)} restored`,
    );
    const outcomes = await sent?.outcomes;
    if (!outcomes) return;
    const restored = new Set(chosen.filter((_, index) => outcomes[index]?.status === 'applied'));
    if (restored.size > 0) toast(`${issuesText(restored.size)} restored.`);
    drop(restored);
  };

  const purge = async (target: Purging) => {
    if (!workspaceId) return;
    const named = target === 'all' ? null : target.ids;
    let removed = 0;
    let failed = false;
    // Named issues go `TRASH_PURGE_MAX` a request; everything goes until the server says nothing is left.
    for (let from = 0; ; from += TRASH_PURGE_MAX) {
      const result = await purgeTrash(workspaceId, named?.slice(from, from + TRASH_PURGE_MAX));
      if (!result.ok) {
        failed = true;
        toast('Couldn’t empty the trash. Try again.');
        break;
      }
      removed += result.purged.length;
      drop(new Set(result.purged));
      const more = named ? from + TRASH_PURGE_MAX < named.length : result.more && result.purged.length > 0;
      if (!more) break;
    }
    const stayed = named && !failed ? named.length - removed : 0;
    const said = [
      removed > 0 ? `${issuesText(removed)} removed for good.` : null,
      stayed > 0 ? `${issuesText(stayed)} not removed: the project is archived, or the trash changed.` : null,
    ].filter((text) => text !== null);
    if (said.length > 0) {
      const text = said.join(' ');
      announce(text);
      toast(text);
    }
    // Read again: what stays is of an archived project, or was deleted meanwhile.
    setAttempt((n) => n + 1);
  };

  const unavailable = !canEdit || !online;
  const inert = {
    'aria-disabled': unavailable || undefined,
    title: unavailable ? needsConnection : undefined,
  } as const;
  const purgeItem = (id: string, label: string, target: Purging) => ({
    id,
    label,
    icon: IconTrash,
    tone: 'danger' as const,
    disabled: unavailable,
    disabledReason: unavailable ? needsConnection : undefined,
    onSelect: () => setPurging(target),
  });
  const purgeItems = [
    ...(chosen.length > 0 ? [purgeItem('chosen', 'Delete for good', { ids: chosen })] : []),
    purgeItem('all', 'Empty trash', 'all'),
  ];
  const purgeTitle =
    purging === 'all' || purging === null ? 'Empty the trash?' : `Delete ${issuesText(purging.ids.length)} for good?`;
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
          <div className="flex flex-col gap-2">
            {/* As high as the Archive's band and as close to the rows, so the other tab's list does not jump. */}
            <div className="flex min-h-32 flex-wrap items-center gap-8 rounded-8 bg-surface-group-header pr-8 pl-16 max-md:min-h-44 md:pl-8">
              <Checkbox
                // Some but not all marked: neither box nor empty, a dash.
                ref={(input) => {
                  if (input) input.indeterminate = chosen.length > 0 && chosen.length < items.length;
                }}
                className="[&_input:indeterminate]:border-accent-button [&_input:indeterminate]:bg-accent-button [&_span:has(>input:indeterminate)]:after:col-start-1 [&_span:has(>input:indeterminate)]:after:row-start-1 [&_span:has(>input:indeterminate)]:after:h-2 [&_span:has(>input:indeterminate)]:after:w-8 [&_span:has(>input:indeterminate)]:after:rounded-full [&_span:has(>input:indeterminate)]:after:bg-accent-on-button [&_span:has(>input:indeterminate)]:after:content-[''] forced-colors:[&_span:has(>input:indeterminate)]:after:bg-[CanvasText]"
                label={chosen.length === 0 ? 'Select all' : `${chosen.length} selected`}
                checked={chosen.length === items.length}
                onChange={(event) => setMarked(new Set(event.target.checked ? items.map((item) => item.id) : []))}
              />
              <div className="ml-auto flex items-center gap-8">
                {chosen.length > 0 && (
                  <Button
                    variant="secondary"
                    size="small"
                    className="max-md:h-36 max-md:px-12"
                    {...inert}
                    onClick={() => {
                      if (!unavailable) void restoreChosen();
                    }}
                  >
                    Restore selected
                  </Button>
                )}
                {isOwner && (
                  <DropdownMenu
                    label="Trash actions"
                    align="end"
                    items={purgeItems}
                    trigger={
                      <IconButton
                        ref={moreButton}
                        icon={IconDots}
                        label="Trash actions"
                        aria-haspopup="menu"
                        className="max-md:size-44"
                      />
                    }
                  />
                )}
              </div>
            </div>
            <ul aria-label="Deleted issues" className="flex flex-col">
              {trash.items.map((issue) => (
                <KeptIssueRow
                  key={issue.id}
                  issueKey={issue.key}
                  title={issue.title}
                  issue={{
                    priority: issue.priority,
                    project_id: issue.project.id,
                    status: issue.status,
                    status_id: issue.status_id,
                  }}
                  // A phone's line has no room for who: the days left are what matter there.
                  note={trashNote(phone ? { ...issue, deleted_by: null } : issue)}
                  select={
                    <Checkbox
                      label={<span className="sr-only">Select {issue.key}</span>}
                      // Takes back the gap before the hidden label.
                      className="-mr-8 md:mr-0"
                      checked={marked.has(issue.id)}
                      onChange={(event) => {
                        const { checked } = event.target;
                        setMarked((current) => {
                          const next = new Set(current);
                          if (checked) next.add(issue.id);
                          else next.delete(issue.id);
                          return next;
                        });
                      }}
                    />
                  }
                  action={{
                    label: 'Restore',
                    icon: IconArrowBackUp,
                    disabled: unavailable,
                    reason: unavailable ? needsConnection : undefined,
                    run: () => void restore(issue),
                  }}
                />
              ))}
            </ul>
            {trash.cursor !== null && (
              <Button variant="secondary" className="self-center max-md:h-36 max-md:px-12" onClick={() => void more()}>
                Show more
              </Button>
            )}
          </div>
        )}
      </ShellContent>
      <ConfirmDialog
        open={purging !== null}
        onOpenChange={(open) => {
          if (!open) setPurging(null);
        }}
        tone="danger"
        title={purgeTitle}
        confirmLabel={purging === 'all' || purging === null ? 'Empty trash' : 'Delete for good'}
        unavailable={unavailable ? needsConnection : undefined}
        returnFocus={moreButton}
        onConfirm={() => (purging ? purge(purging) : undefined)}
      >
        {purging === 'all' || purging === null
          ? 'Every issue in the trash is removed for good, with its comments, history and files. Issues of archived projects stay.'
          : 'They are removed for good, with their comments, history and files.'}{' '}
        This can’t be undone.
      </ConfirmDialog>
    </>
  );
}
