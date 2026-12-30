'use client';

import { useId, useRef, useState } from 'react';
import { soleOwnerId } from '../lib/members';
import { useWorkspace, useWorkspaceMembers } from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import { leaveMessage, leaveWorkspace } from '../lib/workspace/leave-workspace';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { SettingsMessage, SettingsSection } from './settings-section';

/** Why the only owner can't leave (D10). */
export const LAST_OWNER_CANT_LEAVE = 'A workspace needs at least one owner';

/**
 * "Leave workspace" (#700), the last thing in the workspace's settings, for every member. Off, with its reason beside it,
 * for the only owner and without a connection. It asks before it sends anything.
 */
export function LeaveWorkspace() {
  const engine = useSyncEngine();
  const identity = useSyncIdentity();
  const workspace = useWorkspace(identity?.workspaceId ?? '');
  const people = useWorkspaceMembers(identity?.workspaceId ?? '');
  const { online } = useConnectionGuard();
  const needsConnection = useNeedsConnectionText();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const headingId = useId();
  const noteId = useId();

  const offline = online ? undefined : needsConnection;
  const unavailable = !engine
    ? 'Not available yet'
    : soleOwnerId(people) === identity?.userId
      ? LAST_OWNER_CANT_LEAVE
      : offline;

  async function leave() {
    if (!engine) return;
    const outcome = await leaveWorkspace(engine);
    const message = leaveMessage(outcome);
    if (!message) return;
    toast(message, { kind: 'rollback' });
    // Keeps the dialog open.
    throw new Error(message);
  }

  const name = workspace?.name ?? 'this workspace';
  return (
    <SettingsSection
      title="Leave workspace"
      headingId={headingId}
      description="You lose access to its teams, projects and issues. An owner can invite you again."
    >
      <Button
        ref={button}
        className="self-start"
        aria-haspopup="dialog"
        aria-disabled={unavailable ? true : undefined}
        aria-describedby={unavailable ? noteId : undefined}
        onClick={() => !unavailable && setOpen(true)}
      >
        Leave workspace…
      </Button>
      <SettingsMessage id={noteId}>{unavailable}</SettingsMessage>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        tone="danger"
        title={`Leave ${name}?`}
        confirmLabel="Leave workspace"
        unavailable={offline}
        onConfirm={leave}
        returnFocus={button}
      >
        You lose access to its teams, projects and issues, and issues assigned to you are unassigned. Your comments
        stay. An owner can invite you again.
      </ConfirmDialog>
    </SettingsSection>
  );
}
