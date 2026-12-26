'use client';

import { type FormEvent, useRef, useState } from 'react';
import { confirmWithCode, signInConfirmMessage } from '../lib/auth/sign-in-confirm';
import { Button } from './button';
import { Field } from './field';
import { TextInput } from './text-input';

type Props = {
  /** The address the email went to: the code only works with it. Kept in memory, never in the URL. */
  email: string;
  /** Signed in: open `to` (the API's `redirectPath`, already `safeReturnTo`). */
  onSignedIn: (to: string) => void;
  /** The address may not sign in (any more): the screen shows the invite-only state. */
  onInviteOnly: () => void;
  /** Focus the field when shown. */
  autoFocus?: boolean;
  /** The id of the text that says where the code went, read with the field. */
  describedBy?: string;
  /** For tests. */
  confirm?: typeof confirmWithCode;
};

/**
 * The sign-in code field of "Check your email" (F1 step 2): one labelled field, as the glossary names it ("Sign-in
 * code"), and the "Sign in" button. It takes the code the way a phone offers it (`autocomplete="one-time-code"`,
 * the number pad) and a pasted code with spaces. A wrong or expired code puts the message under the field, ties it
 * to the field and moves focus there; every other failure is announced under the button. While the request runs
 * (and while the next page loads after `signed-in`) the button says so and a second submit does nothing.
 */
export function SignInCodeForm({
  email,
  onSignedIn,
  onInviteOnly,
  autoFocus = false,
  describedBy,
  confirm = confirmWithCode,
}: Props) {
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
    const outcome = await confirm(email, input.current?.value ?? '');
    if (outcome.kind === 'signed-in') {
      // Stays pending: the next page loads in place of this one.
      onSignedIn(outcome.to);
      return;
    }
    sending.current = false;
    setPending(false);
    if (outcome.kind === 'invite-only') {
      onInviteOnly();
    } else if (outcome.kind === 'wrong-code' || outcome.kind === 'expired' || outcome.kind === 'invalid-code') {
      setFieldError(signInConfirmMessage(outcome));
      input.current?.focus();
      input.current?.select();
    } else {
      setFieldError(undefined);
      setFormError(signInConfirmMessage(outcome));
    }
  }

  return (
    <form noValidate onSubmit={submit} aria-busy={pending} className="flex flex-col gap-16">
      <Field label="Sign-in code" error={fieldError}>
        <TextInput
          ref={input}
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          // Room for a pasted code with spaces ("123 456"); the API drops them.
          maxLength={16}
          readOnly={pending}
          autoFocus={autoFocus}
          onChange={() => setFieldError(undefined)}
          aria-describedby={describedBy}
          // A wrong code stays selected, so typing replaces it: quietly, beside the field's own error edge.
          className="h-48 max-md:h-48 [&_input]:text-issue-title [&_input]:tracking-[0.3em] [&_input]:tabular-nums [&_input]:selection:bg-surface-chip [&_input]:selection:text-text-primary"
        />
      </Field>
      <Button type="submit" variant="primary" aria-disabled={pending} className="min-h-input w-full max-lg:h-44">
        {pending ? 'Signing in…' : 'Sign in'}
      </Button>
      {/* Always in the page, so a screen reader announces the message as it appears. */}
      <p role="alert" className="text-small text-danger-text empty:hidden">
        {formError}
      </p>
    </form>
  );
}
