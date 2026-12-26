'use client';

import { WORKSPACE_DELETION_GRACE_DAYS } from '@thrustq/shared';
import { useId, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { useWorkspace, useWorkspaceRole } from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import {
  deleteWorkspace,
  deletionDateText,
  deletionMessage,
  restoreWorkspace,
} from '../lib/workspace/delete-workspace';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { Field } from './field';
import { sectionHeading } from './section-heading';
import { settingsSection } from './settings-layout';
import { TextInput } from './text-input';

/** The grace period in words, for what the person reads before they delete. */
const GRACE = `${WORKSPACE_DELETION_GRACE_DAYS} days`;

/** "Keep workspace": takes a scheduled deletion back. Owners only; needs a connection. */
function KeepWorkspaceButton() {
  const engine = useSyncEngine();
  const { online } = useConnectionGuard();
  const needsConnection = useNeedsConnectionText();
  const noteId = useId();
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const inert = busy || !online || !engine;

  async function keep() {
    if (inert || sending.current) return;
    sending.current = true;
    setBusy(true);
    const outcome = await restoreWorkspace(engine);
    sending.current = false;
    setBusy(false);
    const message = deletionMessage(outcome, 'keep');
    if (message) toast(message, { kind: 'rollback' });
    else toast('The workspace stays');
  }

  return (
    <>
      <Button
        variant="secondary"
        aria-disabled={inert ? true : undefined}
        aria-busy={busy || undefined}
        aria-describedby={online ? undefined : noteId}
        onClick={() => void keep()}
      >
        Keep workspace
      </Button>
      {!online && (
        <span id={noteId} className="text-small text-text-tertiary">
          {needsConnection}
        </span>
      )}
    </>
  );
}

/**
 * The line over every page of a workspace that is scheduled for deletion (#700): the date, for everyone in it, and the
 * way back for an owner. Nothing while no deletion is scheduled.
 */
export function DeletionNotice() {
  const identity = useSyncIdentity();
  const workspace = useWorkspace(identity?.workspaceId ?? '');
  const role = useWorkspaceRole(identity?.userId);
  if (!workspace?.delete_after) return null;
  return (
    <div role="status" className="flex shrink-0 flex-wrap items-center gap-12 px-16 py-8">
      <p className="m-0 min-w-0 flex-1 text-small text-danger-text">
        This workspace will be deleted on {deletionDateText(workspace.delete_after)}, with its teams, projects and
        issues.
      </p>
      {role === 'owner' && <KeepWorkspaceButton />}
    </div>
  );
}

/**
 * "Delete workspace" in workspace settings (#700), owners only (the page is). The person types the workspace's name to
 * confirm; the deletion takes effect after the grace period, and until then this shows the date and the way back.
 */
export function DeleteWorkspace({ name, deleteAfter }: { name: string; deleteAfter: string | null | undefined }) {
  const engine = useSyncEngine();
  const { online } = useConnectionGuard();
  const needsConnection = useNeedsConnectionText();
  const headingId = useId();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const button = useRef<HTMLButtonElement>(null);
  const matches = typed.trim() === name;

  async function confirm() {
    if (!engine) return;
    const outcome = await deleteWorkspace(engine, typed);
    const message = deletionMessage(outcome, 'delete');
    if (!message) return;
    toast(message, { kind: 'rollback' });
    // Keeps the dialog open.
    throw new Error(message);
  }

  return (
    // Last, on a surface of its own: nothing else on the page can't be taken back.
    <section aria-labelledby={headingId} className={cx(settingsSection, 'items-start')}>
      <div className="flex flex-col gap-8">
        <h2 id={headingId} className={sectionHeading}>
          Delete workspace
        </h2>
        <p className="m-0 text-body text-text-secondary">
          {deleteAfter
            ? `Scheduled for ${deletionDateText(deleteAfter)}.`
            : `Removes the workspace and everything in it after ${GRACE}. Until then any owner can keep it.`}
        </p>
      </div>
      {deleteAfter ? (
        <div className="flex flex-wrap items-center gap-8">
          <KeepWorkspaceButton />
        </div>
      ) : (
        <Button
          ref={button}
          variant="secondary"
          className="text-danger-text!"
          aria-haspopup="dialog"
          onClick={() => {
            setTyped('');
            setOpen(true);
          }}
        >
          Delete workspace…
        </Button>
      )}
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        tone="danger"
        title={`Delete ${name}?`}
        confirmLabel="Delete workspace"
        unavailable={!online ? needsConnection : matches ? undefined : 'Type the name to confirm'}
        onConfirm={confirm}
        returnFocus={button}
      >
        <p className="mt-0 mb-16">
          In {GRACE} its teams, projects, issues and comments are removed for good, for everyone in it. Export the data
          first if you want to keep it.
        </p>
        <Field label={`Type ${name} to confirm`}>
          <TextInput
            autoComplete="off"
            spellCheck={false}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
        </Field>
      </ConfirmDialog>
    </section>
  );
}
