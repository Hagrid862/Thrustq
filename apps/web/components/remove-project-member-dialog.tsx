'use client';

import type { ProjectMemberRemovalImpact } from '@thrustq/shared';
import { type RefObject, useEffect, useState } from 'react';
import { api } from '../lib/api/client';
import { removalImpactText } from '../lib/project/project-settings';
import { safeReportError } from '../lib/report-error';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';

type Impact =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ready'; impact: ProjectMemberRemovalImpact; refreshing: boolean };

type Props = {
  /** `false` while it closes. */
  open: boolean;
  projectId: string;
  projectName: string;
  userId: string;
  /** What the person is called in the dialog: the name, or the email. */
  name: string;
  /** Owners keep seeing every project, so nothing of theirs is unassigned and there is nothing to ask. */
  owner: boolean;
  /** The issues assigned to them, counted in the local copy when the dialog opened: what offline shows. */
  localAssigned: number;
  /** Whether the connection is up. */
  online: boolean;
  /** Why the removal can't be sent now (offline, sync stopped), or `undefined`. */
  unavailable: string | undefined;
  /** Runs the removal; rejects (after telling the person) when it didn't happen, so the dialog stays open. */
  onConfirm: () => Promise<void>;
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
};

/**
 * The remove confirmation of a member of a private project with its impact (F15, step 1): the dialog opens at once,
 * asks `GET /api/projects/{projectId}/members/{userId}/removal-impact` and says how many issues will be unassigned
 * (D9), the number the removal then produces. The server counts every issue; the local copy may not hold them all
 * (#182), so the local count is only the fallback when there is no connection and no answer yet. The confirm button is
 * unavailable (not hidden) with no connection, as removing is online-only (ADR 0002). When the connection is back the
 * server is asked again, and Remove waits for its answer. It also waits for the first answer, and after a failed one.
 * Focus starts on Cancel (destructive), `Esc` cancels and focus returns to the "⋯" button.
 */
export function RemoveProjectMemberDialog({
  open,
  projectId,
  projectName,
  userId,
  name,
  owner,
  localAssigned,
  online,
  unavailable: connection,
  onConfirm,
  onClose,
  returnFocus,
}: Props) {
  const [state, setState] = useState<Impact>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  // Asked when the dialog opens with a connection, again when it comes back (the numbers may be stale after a long
  // offline stretch; the old ones stay on screen meanwhile) and on "Try again".
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` only re-runs the request
  useEffect(() => {
    if (!online || owner) return;
    const controller = new AbortController();
    setState((current) => (current.status === 'ready' ? { ...current, refreshing: true } : { status: 'loading' }));
    api('get', '/api/projects/{projectId}/members/{userId}/removal-impact', {
      path: { projectId, userId },
      signal: controller.signal,
    }).then(
      (impact) => setState({ status: 'ready', impact, refreshing: false }),
      (error: unknown) => {
        if (controller.signal.aborted) return;
        safeReportError(error);
        setState({ status: 'failed' });
      },
    );
    return () => controller.abort();
  }, [projectId, userId, online, owner, attempt]);

  const waiting = !owner && (state.status === 'loading' || (state.status === 'ready' && state.refreshing));
  const reason =
    connection ??
    (waiting
      ? `Checking what ${name} will lose…`
      : !owner && state.status === 'failed'
        ? `Couldn’t check what ${name} will lose`
        : undefined);
  // The server's number once it has answered (offline too: the sentence doesn't change under the person); until then,
  // and with no connection to ask, the local copy's.
  const assignedIssues = state.status === 'ready' ? state.impact.unassignedIssues : localAssigned;

  return (
    <ConfirmDialog
      open={open}
      tone="danger"
      title={`Remove ${name} from the project?`}
      confirmLabel={`Remove ${name}`}
      unavailable={reason}
      returnFocus={returnFocus}
      onConfirm={onConfirm}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      {owner || !online || state.status === 'ready' ? (
        removalImpactText(name, projectName, { owner, assignedIssues })
      ) : state.status === 'failed' ? (
        <>
          Couldn’t check what {name} will lose.{' '}
          <Button variant="text" size="small" onClick={() => setAttempt((count) => count + 1)}>
            Try again
          </Button>
        </>
      ) : (
        `Checking what ${name} will lose…`
      )}
    </ConfirmDialog>
  );
}
