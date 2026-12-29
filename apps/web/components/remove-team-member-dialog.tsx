'use client';

import type { TeamMemberRemovalImpact } from '@thrustq/shared';
import { type RefObject, useEffect, useState } from 'react';
import { api } from '../lib/api/client';
import { safeReportError } from '../lib/report-error';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { teamRemovalImpactText } from '../lib/team/team-settings';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';

type Impact = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; impact: TeamMemberRemovalImpact };

type Props = {
  /** `false` while it closes. */
  open: boolean;
  teamId: string;
  userId: string;
  /** What the person is called in the dialog: the name, or the email. */
  name: string;
  /** Whether the connection is up. Removing is online-only (ADR 0002): the confirm button waits for it. */
  online: boolean;
  /** Runs the removal; rejects (after telling the person) when it didn't happen, so the dialog stays open. */
  onConfirm: () => Promise<void>;
  onClose: () => void;
  returnFocus: RefObject<HTMLElement | null>;
};

/**
 * The remove confirmation of a team member with its impact (F15, step 1): the dialog opens at once, asks
 * `GET /api/teams/{teamId}/members/{userId}/removal-impact` and says how many projects the person will lose and how
 * many issues will be unassigned. It works like the workspace's `RemoveMemberDialog`: the confirm button is
 * unavailable (not hidden) until the numbers are in and while there is no connection; focus starts on Cancel
 * (destructive), `Esc` cancels and focus returns to the "⋯" button.
 */
export function RemoveTeamMemberDialog({ open, teamId, userId, name, online, onConfirm, onClose, returnFocus }: Props) {
  const needsConnection = useNeedsConnectionText();
  const [state, setState] = useState<Impact>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  // Asked when the dialog opens with a connection, again when it comes back (the numbers may be stale after a long
  // offline stretch; the old ones stay on screen meanwhile) and on "Try again".
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` only re-runs the request
  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    setState((current) => (current.status === 'ready' ? current : { status: 'loading' }));
    api('get', '/api/teams/{teamId}/members/{userId}/removal-impact', {
      path: { teamId, userId },
      signal: controller.signal,
    }).then(
      (impact) => setState({ status: 'ready', impact }),
      (error: unknown) => {
        if (controller.signal.aborted) return;
        safeReportError(error);
        setState((current) => (current.status === 'ready' ? current : { status: 'failed' }));
      },
    );
    return () => controller.abort();
  }, [teamId, userId, online, attempt]);

  const unavailable = !online
    ? needsConnection
    : state.status === 'loading'
      ? 'Checking what they will lose…'
      : state.status === 'failed'
        ? 'Couldn’t check what they will lose'
        : undefined;

  return (
    <ConfirmDialog
      open={open}
      tone="danger"
      title={`Remove ${name} from the team?`}
      confirmLabel={`Remove ${name}`}
      unavailable={unavailable}
      returnFocus={returnFocus}
      onConfirm={onConfirm}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      {state.status === 'ready' ? (
        teamRemovalImpactText(name, state.impact)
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
