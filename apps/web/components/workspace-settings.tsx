'use client';

import { type FormEvent, useId, useRef, useState } from 'react';
import { useStoreStatus, useWorkspace, useWorkspaceRole } from '../lib/store';
import { useCanEdit, useSyncEngine, useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { type RenameOutcome, renameMessage, renameWorkspace } from '../lib/workspace/rename-workspace';
import { Button } from './button';
import { Field } from './field';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { ShellPlaceholder } from './shell-placeholder';
import { TextInput } from './text-input';
import { Tooltip } from './tooltip';

const TITLE = 'Settings';

/** Why Save is off while there is no connection (components.md, offline states). */
const NEEDS_CONNECTION = 'Needs a connection';

type Props = {
  /** For tests. */
  rename?: typeof renameWorkspace;
};

/**
 * Workspace settings (#224): the name, owners only. Reached from the workspace menu, whose Settings item only owners
 * see; the page checks the role again, so a member who opens the address gets the same Not found as for a page that
 * doesn't exist (D3), after the local copy has answered who they are. Until then, the skeleton: a missing role is not
 * yet "not an owner".
 */
export function WorkspaceSettings({ rename = renameWorkspace }: Props) {
  const identity = useSyncIdentity();
  const status = useStoreStatus();
  const sync = useSyncStatus();
  const role = useWorkspaceRole(identity?.userId);
  const workspace = useWorkspace(identity?.workspaceId ?? '');

  if (!identity || status !== 'ready') return <ShellPlaceholder title={TITLE} />;
  if (role === 'owner') return <RenameForm name={workspace?.name ?? ''} rename={rename} />;
  // A member, or someone with no current membership in a copy that has had its first pull (a row missing from it is
  // then really missing). Before that pull the role may still be on its way.
  if (role !== null || sync.hasCopy) return <ShellNotFound />;
  return <ShellPlaceholder title={TITLE} />;
}

/**
 * The name field and Save (the field-and-Save pattern; Not prototyped). Renaming needs a connection (ADR 0002):
 * offline, Save stays focusable but `aria-disabled`, with the reason in a tooltip and beside the button, and `Enter`
 * does nothing. The name is checked when the form is sent; a bad one goes under the field and focus returns there.
 * Any other failure is announced under the button and keeps what was typed. The new name shows in the sidebar with the
 * pull that follows the save, and on other clients with theirs. The address and the issue IDs never change (D15), so
 * they are not editable here.
 */
function RenameForm({ name, rename }: { name: string; rename: typeof renameWorkspace }) {
  const engine = useSyncEngine();
  const sync = useSyncStatus();
  const canEdit = useCanEdit();
  const offline = sync.state === 'offline';
  const noteId = useId();

  /** What the person typed; `null` while they haven't, so the field follows the name in the local copy. */
  const [draft, setDraft] = useState<string | null>(null);
  /** The name just saved, until the pull brings it: the form is not "changed" in that moment. */
  const [saved, setSaved] = useState<{ name: string; replaces: string } | null>(null);
  const [fieldError, setFieldError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [pending, setPending] = useState(false);
  // The state updates after the render; the ref stops a second submit in the same tick.
  const sending = useRef(false);
  const input = useRef<HTMLInputElement>(null);

  // The pull brought a name (ours or another client's): the bridge has done its job, and must not apply again if the
  // name later returns to the one it replaced.
  if (saved && name !== saved.replaces) setSaved(null);
  const known = saved ? saved.name : name;
  const value = draft ?? known;
  const changed = value.trim() !== known;
  const connected = canEdit && !offline;
  const inert = pending || !connected || !changed;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || inert || !engine) return;
    sending.current = true;
    setPending(true);
    setFormError(undefined);
    const outcome: RenameOutcome = await rename(engine, value);
    sending.current = false;
    setPending(false);
    if (outcome.kind === 'renamed') {
      setSaved({ name: outcome.name, replaces: name });
      setDraft(null);
      setFieldError(undefined);
      toast('Workspace renamed');
    } else if (outcome.kind === 'invalid-name') {
      setFieldError(renameMessage(outcome));
      input.current?.focus();
    } else {
      setFieldError(undefined);
      setFormError(renameMessage(outcome));
    }
  }

  const save = (
    <Button type="submit" variant="primary" aria-disabled={inert} aria-describedby={offline ? noteId : undefined}>
      {pending ? 'Saving…' : 'Save'}
    </Button>
  );

  return (
    <>
      <ShellHeader title={TITLE} />
      <ShellContent>
        <form noValidate onSubmit={submit} aria-busy={pending} className="flex w-480 max-w-full flex-col gap-16 p-24">
          <Field
            label="Workspace name"
            error={fieldError}
            hint="Shown in the sidebar and in invitations. The address and issue IDs stay the same."
          >
            <TextInput
              ref={input}
              name="name"
              autoComplete="organization"
              value={value}
              onChange={(event) => {
                setDraft(event.target.value);
                setFieldError(undefined);
              }}
              readOnly={pending}
            />
          </Field>
          <div className="flex items-center gap-12">
            {offline ? <Tooltip label={NEEDS_CONNECTION}>{save}</Tooltip> : save}
            {offline && (
              <p id={noteId} className="text-small text-text-tertiary">
                {NEEDS_CONNECTION}
              </p>
            )}
          </div>
          {/* Always in the page, so a screen reader announces the message as it appears. */}
          <p role="alert" className="text-small text-danger-text empty:hidden">
            {formError}
          </p>
        </form>
      </ShellContent>
    </>
  );
}
