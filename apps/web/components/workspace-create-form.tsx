'use client';

import { type FormEvent, useRef, useState } from 'react';
import { createWorkspace, createWorkspaceMessage, namePreview } from '../lib/workspace/create-workspace';
import { Button } from './button';
import { Field } from './field';
import { TextInput } from './text-input';

type Props = {
  /** Created: open `to`, the first-run list of the Triage project. */
  onCreated: (to: string) => void;
  /** This person may not create one: the screen shows the invite-only state. */
  onInviteOnly: () => void;
  /** For tests. */
  create?: typeof createWorkspace;
};

/**
 * `[WS-CREATE]` (F1 step 5): one field, the workspace name, and one button. The hint shows the address and issue IDs
 * the name leads to, because neither can change later. The name is checked when the form is sent; a bad one puts the
 * message under the field, ties it to the field and moves focus there. Every other failure is announced under the
 * button and keeps what was typed. While the request runs (and while the next page loads) the button says so and a
 * second submit does nothing.
 */
export function WorkspaceCreateForm({ onCreated, onInviteOnly, create = createWorkspace }: Props) {
  const [name, setName] = useState('');
  const [fieldError, setFieldError] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [pending, setPending] = useState(false);
  // The state updates after the render; the ref stops a second submit in the same tick.
  const sending = useRef(false);
  const input = useRef<HTMLInputElement>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current) return;
    sending.current = true;
    setPending(true);
    setFormError(undefined);
    const outcome = await create(name);
    if (outcome.kind === 'created') {
      // Stays pending: the next page loads in place of this one.
      onCreated(outcome.to);
      return;
    }
    sending.current = false;
    setPending(false);
    if (outcome.kind === 'invite-only') {
      onInviteOnly();
    } else if (outcome.kind === 'invalid-name') {
      setFieldError(createWorkspaceMessage(outcome));
      input.current?.focus();
    } else {
      setFieldError(undefined);
      setFormError(createWorkspaceMessage(outcome));
    }
  }

  const preview = namePreview(name);

  return (
    <form noValidate onSubmit={submit} aria-busy={pending} className="flex flex-col gap-16">
      <Field
        label="Workspace name"
        error={fieldError}
        hint={
          preview
            ? `Address like /${preview.slug}, issue IDs like ${preview.prefix}-1. Neither can be changed later.`
            : "The name sets your address and issue IDs, which can't be changed later."
        }
      >
        <TextInput
          ref={input}
          name="name"
          autoComplete="organization"
          placeholder="Acme"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setFieldError(undefined);
          }}
          readOnly={pending}
          autoFocus
          className="max-lg:h-44"
        />
      </Field>
      {/* The error takes the hint's place, and what can't be changed later still has to be read before the next try. */}
      {fieldError && (
        <p className="-mt-8 text-small text-text-tertiary">
          The name sets your address and issue IDs, which can't be changed later.
        </p>
      )}
      <Button type="submit" variant="primary" aria-disabled={pending} className="min-h-input w-full max-lg:h-44">
        {pending ? 'Creating…' : 'Create workspace'}
      </Button>
      {/* Always in the page, so a screen reader announces the message as it appears. */}
      <p role="alert" className="text-small text-danger-text empty:hidden">
        {formError}
      </p>
    </form>
  );
}
