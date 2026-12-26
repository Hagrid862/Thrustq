'use client';

import { type FormEvent, useRef, useState } from 'react';
import { requestSignIn, type SignInRequestOutcome, signInErrorMessage } from '../lib/auth/sign-in-request';
import { invitationTokenFor } from '../lib/invitation/pending';
import { Button } from './button';
import { Field } from './field';
import { TextInput } from './text-input';

type Props = {
  /** The page to open after sign-in, already `safeReturnTo`. */
  returnTo: string;
  /** Filled in when the person comes back to change the address. */
  defaultEmail?: string;
  /** Focus the field when shown. */
  autoFocus?: boolean;
  /** Called with `sent` and `invite-only`; the screen moves on. The other answers stay here as errors. */
  onDone: (outcome: Extract<SignInRequestOutcome, { kind: 'sent' | 'invite-only' }>) => void;
  /** For tests. */
  request?: typeof requestSignIn;
};

/**
 * `[SIGNIN]`, the email step (F1 step 1): one field and one button. The address is checked when the form is sent, not
 * while typing. An invalid address puts the message under the field, ties it to the field and moves focus there;
 * every other failure is announced under the button and keeps what was typed. While the request runs, the button
 * says so and a second submit (a double click, `Enter` again) does nothing.
 */
export function SignInEmailForm({
  returnTo,
  defaultEmail = '',
  autoFocus = false,
  onDone,
  request = requestSignIn,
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
    // Coming from an invitation (F3): its token goes with the request, so the invited address may sign in.
    const invitationToken = invitationTokenFor(returnTo);
    const address = input.current?.value ?? '';
    const outcome = invitationToken
      ? await request(address, returnTo, undefined, invitationToken)
      : await request(address, returnTo);
    sending.current = false;
    setPending(false);
    if (outcome.kind === 'sent' || outcome.kind === 'invite-only') {
      setFieldError(undefined);
      onDone(outcome);
    } else if (outcome.kind === 'invalid-email') {
      setFieldError(signInErrorMessage(outcome));
      input.current?.focus();
    } else {
      setFieldError(undefined);
      setFormError(signInErrorMessage(outcome));
    }
  }

  return (
    <form noValidate onSubmit={submit} aria-busy={pending} className="flex flex-col gap-16">
      <Field label="Email" error={fieldError}>
        <TextInput
          ref={input}
          type="email"
          name="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="name@example.com"
          defaultValue={defaultEmail}
          readOnly={pending}
          autoFocus={autoFocus}
          // What was wrong with the old value says nothing about the one being typed.
          onChange={() => setFieldError(undefined)}
          className="max-lg:h-44"
        />
      </Field>
      <Button type="submit" variant="primary" aria-disabled={pending} className="min-h-input w-full max-lg:h-44">
        {pending ? 'Sending…' : 'Continue'}
      </Button>
      {/* Always in the page, so a screen reader announces the message as it appears. */}
      <p role="alert" className="text-small text-danger-text empty:hidden">
        {formError}
      </p>
    </form>
  );
}
