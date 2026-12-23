'use client';

import { type ReactNode, type RefObject, useState } from 'react';
import { soleOwnerId } from '../lib/members';
import { useWorkspace, useWorkspaceMembers } from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import { leaveMessage, leaveWorkspace } from '../lib/workspace/leave-workspace';
import { ConfirmDialog } from './confirm-dialog';

/** Why the only owner can't leave (D10). */
export const LAST_OWNER_CANT_LEAVE = 'A workspace needs at least one owner';

/**
 * "Leave workspace" (#700). A hook, not an item: the entry is in the workspace menu, which closes before it runs. The
 * caller shows `dialog` anywhere in its tree, calls `start` from the menu item and disables the item with `disabled`
 * when there is a reason: no connection, or the person is the only owner.
 */
export function useLeaveWorkspace(returnFocus?: RefObject<HTMLElement | null>): {
  start: () => void;
  disabled: string | undefined;
  dialog: ReactNode;
} {
  const engine = useSyncEngine();
  const identity = useSyncIdentity();
  const workspace = useWorkspace(identity?.workspaceId ?? '');
  const people = useWorkspaceMembers(identity?.workspaceId ?? '');
  const { online } = useConnectionGuard();
  const needsConnection = useNeedsConnectionText();
  const [open, setOpen] = useState(false);

  const offline = online ? undefined : needsConnection || 'Needs a connection';
  const disabled = !engine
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
  return {
    start: () => setOpen(true),
    disabled,
    dialog: (
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        tone="danger"
        title={`Leave ${name}?`}
        confirmLabel="Leave workspace"
        unavailable={offline}
        onConfirm={leave}
        returnFocus={returnFocus}
      >
        You lose access to its teams, projects and issues, and issues assigned to you are unassigned. Your comments
        stay. An owner can invite you again.
      </ConfirmDialog>
    ),
  };
}
