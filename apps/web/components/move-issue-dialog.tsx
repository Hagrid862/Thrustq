'use client';

import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { issueKey } from '../lib/issue/issue-key';
import { useIssueMutation } from '../lib/issue/use-issue-mutation';
import {
  type MoveTargets,
  personLabel,
  Query,
  selectProjectViewers,
  useIssue,
  useMoveTargets,
  useRow,
  useStore,
  useUser,
} from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import { ConfirmDialog } from './confirm-dialog';

const NO_TARGETS: MoveTargets[] = [];

type Target = { id: string; name: string; prefix: string; assigneeLoses: boolean };

export type MoveIssue = {
  /** The projects the issue can go to, by team: every project the person sees except its own (F14, D23). */
  targets: MoveTargets[];
  /** Whether the person can change things at all (the copy is confirmed and sync hasn't stopped). */
  canEdit: boolean;
  /** Moving needs the server to give the number, so it is online-only (ADR 0002). */
  online: boolean;
  /** Opens the confirmation for a project of `targets`. Anything else is ignored. */
  request: (projectId: string | null) => void;
  /** The confirmation dialog: render it once, next to whatever offers the move. `null` while the issue isn't known. */
  dialog: ReactNode;
};

/**
 * The Move to project action of one issue (F14, #116), shared by the project picker, the command menu step and the
 * issue menu: `request(projectId)` asks "Move WEB-42 to API?" ("WEB-42 will get a new ID in API. Links to WEB-42 will
 * keep working.", and "Ana will be unassigned." when the assignee can't see the target, D9); confirming sends
 * `issue.move`. The server gives the new number, so the copy changes when the pull brings it: the header and the address
 * then show the new ID (#114). `returnFocus` is where focus goes when the dialog closes, if not where it came from.
 */
export function useMoveIssue(issueId: string, returnFocus?: RefObject<HTMLElement | null>): MoveIssue {
  const needsConnection = useNeedsConnectionText();
  const store = useStore();
  const issue = useIssue(issueId);
  const project = useRow('project', issue?.project_id);
  const assignee = useUser(issue?.assignee_id);
  const myId = useSyncIdentity()?.userId;
  const reachable = useMoveTargets(myId, issue?.project_id ?? '');
  // An issue of an archived project can't leave it: nothing offers the move.
  const targets = project?.archived_at ? NO_TARGETS : reachable;
  const { canEdit, online, mutate } = useIssueMutation();
  const [target, setTarget] = useState<Target | null>(null);
  const moving = useRef<string | null>(null);

  // The connection dropped, or sync stopped, after Confirm: the answer may take as long as the outage, and the dialog
  // ignores `Esc` while it waits, so it closes instead of trapping the person. The move goes out when back online.
  useEffect(() => {
    if (online || !target || moving.current !== issueId) return;
    setTarget(null);
    toast(canEdit ? 'The move will happen when the connection is back.' : 'Sync stopped. The move was not sent.');
  }, [online, canEdit, target, issueId]);

  const request = useCallback(
    (projectId: string | null) => {
      if (!issue) return;
      const picked = targets.flatMap(({ projects }) => projects).find((p) => p.id === projectId);
      if (!picked) return;
      const sees = selectProjectViewers(new Query(store), picked.id).some((user) => user.id === issue.assignee_id);
      setTarget({
        id: picked.id,
        name: picked.name,
        prefix: picked.prefix,
        assigneeLoses: issue.assignee_id !== null && !sees,
      });
    },
    [issue, targets, store],
  );

  if (!issue || !project) return { targets, canEdit, online, request, dialog: null };
  const key = issueKey(project.prefix, issue);

  const move = async () => {
    if (!target) return;
    moving.current = issueId;
    try {
      const handle = await mutate('issue.move', { issue_id: issueId, project_id: target.id });
      const outcome = await handle?.settled;
      // A refusal is told by the engine's toast; only the success has no other voice.
      if (outcome?.status === 'applied') {
        toast(`${key} moved to ${target.prefix}-${String(outcome.result.number)}.`);
      }
    } finally {
      moving.current = null;
    }
  };

  const assigneeName = assignee ? personLabel(assignee) : 'The assignee';
  const dialog = (
    <ConfirmDialog
      open={target !== null}
      onOpenChange={(next) => {
        if (!next) setTarget(null);
      }}
      title={`Move ${key} to ${target?.name ?? ''}?`}
      confirmLabel="Move issue"
      onConfirm={move}
      unavailable={online ? undefined : needsConnection}
      returnFocus={returnFocus}
    >
      {`${key} will get a new ID in ${target?.name ?? ''}. Links to ${key} will keep working.`}
      {target?.assigneeLoses ? ` ${assigneeName} will be unassigned.` : ''}
    </ConfirmDialog>
  );
  return { targets, canEdit, online, request, dialog };
}
