'use client';

import type { WorkspaceMemberRemovalImpact } from '@thrustq/shared';
import { type RefObject, useEffect, useState } from 'react';
import { api } from '../lib/api/client';
import { NEEDS_CONNECTION_TEXT, removalImpactText } from '../lib/members';
import { safeReportError } from '../lib/report-error';
import { ConfirmDialog } from './confirm-dialog';

type Impact = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; impact: WorkspaceMemberRemovalImpact };

type Props = {
  workspaceId: string;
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
 * The remove confirmation with its impact (F15, step 1): the dialog opens at once, asks
 * `GET /api/workspaces/{workspaceId}/members/{userId}/removal-impact` and says what the person will lose. The confirm
 * button is unavailable (not hidden) until the numbers are in and while there is no connection. Focus starts on
 * Cancel (destructive), `Esc` cancels and focus returns to the "⋯" button.
 */
export function RemoveMemberDialog({ workspaceId, userId, name, online, onConfirm, onClose, returnFocus }: Props) {
  const [state, setState] = useState<Impact>({ status: 'loading' });
  const ready = state.status === 'ready';

  // Asked once the connection is there; a failure while offline is asked again when it comes back.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `ready` only skips asking again
  useEffect(() => {
    if (ready || !online) return;
    const controller = new AbortController();
    setState({ status: 'loading' });
    api('get', '/api/workspaces/{workspaceId}/members/{userId}/removal-impact', {
      path: { workspaceId, userId },
      signal: controller.signal,
    }).then(
      (impact) => setState({ status: 'ready', impact }),
      (error: unknown) => {
        if (controller.signal.aborted) return;
        safeReportError(error);
        setState({ status: 'failed' });
      },
    );
    return () => controller.abort();
  }, [workspaceId, userId, online]);

  const unavailable = !online
    ? NEEDS_CONNECTION_TEXT
    : state.status === 'loading'
      ? 'Checking what they will lose…'
      : state.status === 'failed'
        ? 'Couldn’t check what they will lose'
        : undefined;

  return (
    <ConfirmDialog
      open
      tone="danger"
      title={`Remove ${name}?`}
      confirmLabel={`Remove ${name}`}
      unavailable={unavailable}
      returnFocus={returnFocus}
      onConfirm={onConfirm}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {state.status === 'ready'
        ? removalImpactText(name, state.impact)
        : state.status === 'failed'
          ? `Couldn’t check what ${name} will lose.`
          : `Checking what ${name} will lose…`}
    </ConfirmDialog>
  );
}
