'use client';

import { type FormEvent, useId, useRef, useState } from 'react';
import { useConnectionGuard, useSyncEngine } from '../lib/sync/provider';
import { useNeedsConnectionText } from '../lib/sync/use-needs-connection-text';
import { toast } from '../lib/toast';
import type { RenameOutcome } from '../lib/workspace/rename-workspace';
import { Button } from './button';
import { Field } from './field';
import { TextInput } from './text-input';
import { Tooltip } from './tooltip';

type Props = {
  /** The visible label of the field ("Workspace name"). */
  label: string;
  hint: string;
  /** The name in the local copy. The field follows it until the person types. */
  name: string;
  /** Sends the rename and says how it ended. Never throws. */
  rename: (value: string) => Promise<RenameOutcome>;
  /** The line under the field or under the form for an outcome that keeps the person on the form. */
  message: (outcome: RenameOutcome) => string | undefined;
  /** The toast after the server applied it ("Workspace renamed"). */
  renamedToast: string;
  autoComplete?: string;
};

/**
 * The name field with Save beside it (the field-and-Save pattern; Not prototyped), shared by the workspace, team and
 * project settings. Renaming needs a connection (ADR 0002): offline, Save stays focusable but `aria-disabled`, with the
 * reason in a tooltip and under the field, and `Enter` does nothing. The name is checked when the form is sent; a bad one goes
 * under the field and focus returns there. Any other failure is announced under the button and keeps what was typed.
 * The new name shows elsewhere with the pull that follows the save.
 */
export function RenameForm({ label, hint, name, rename, message, renamedToast, autoComplete }: Props) {
  const needsConnection = useNeedsConnectionText();
  const engine = useSyncEngine();
  const { canEdit, online: connected } = useConnectionGuard();
  const offline = canEdit && !connected;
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
  const inert = pending || !connected || !changed;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || inert || !engine) return;
    sending.current = true;
    setPending(true);
    setFormError(undefined);
    const outcome = await rename(value);
    sending.current = false;
    setPending(false);
    if (outcome.kind === 'renamed') {
      setSaved({ name: outcome.name, replaces: name });
      setDraft(null);
      setFieldError(undefined);
      toast(renamedToast);
    } else if (outcome.kind === 'invalid-name') {
      setFieldError(message(outcome));
      input.current?.focus();
    } else {
      setFieldError(undefined);
      setFormError(message(outcome));
    }
  }

  const save = (
    <Button
      type="submit"
      aria-disabled={inert}
      aria-describedby={offline ? noteId : undefined}
      // As tall as the field it stands beside.
      className="min-h-input shrink-0 max-md:h-44"
    >
      {pending ? 'Saving…' : 'Save'}
    </Button>
  );

  return (
    <form noValidate onSubmit={submit} aria-busy={pending} className="flex w-480 max-w-full flex-col gap-16 p-16">
      <Field label={label} error={fieldError} hint={hint}>
        <div className="flex items-center gap-8">
          <TextInput
            ref={input}
            name="name"
            autoComplete={autoComplete ?? 'off'}
            value={value}
            onChange={(event) => {
              setDraft(event.target.value);
              setFieldError(undefined);
            }}
            readOnly={pending}
            className="min-w-0 flex-1"
          />
          {offline ? <Tooltip label={needsConnection}>{save}</Tooltip> : save}
        </div>
      </Field>
      {offline && (
        <p id={noteId} className="-mt-8 text-small text-text-tertiary">
          {needsConnection}
        </p>
      )}
      {/* Always in the page, so a screen reader announces the message as it appears. */}
      <p role="alert" className="text-small text-danger-text empty:hidden">
        {formError}
      </p>
    </form>
  );
}
