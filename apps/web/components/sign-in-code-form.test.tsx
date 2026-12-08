// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SignInConfirmOutcome } from '../lib/auth/sign-in-confirm';
import { SignInCodeForm } from './sign-in-code-form';

function deferred() {
  let resolve!: (outcome: SignInConfirmOutcome) => void;
  const promise = new Promise<SignInConfirmOutcome>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function setup(answer: SignInConfirmOutcome | Promise<SignInConfirmOutcome>) {
  const confirm = vi.fn(async () => answer);
  const onSignedIn = vi.fn();
  const onInviteOnly = vi.fn();
  render(
    <SignInCodeForm email="ana@example.com" onSignedIn={onSignedIn} onInviteOnly={onInviteOnly} confirm={confirm} />,
  );
  const input = screen.getByRole('textbox', { name: 'Sign-in code' }) as HTMLInputElement;
  return { confirm, onSignedIn, onInviteOnly, input, user: userEvent.setup() };
}

describe('SignInCodeForm', () => {
  afterEach(cleanup);

  it('is one labelled field a phone can fill from the email', () => {
    const { input } = setup({ kind: 'wrong-code' });
    expect(input.getAttribute('inputmode')).toBe('numeric');
    expect(input.getAttribute('autocomplete')).toBe('one-time-code');
    expect(input.closest('form')?.noValidate).toBe(true);
  });

  it('signs in with a pasted code with spaces and the address, and opens the page the API names', async () => {
    const { confirm, onSignedIn, input, user } = setup({ kind: 'signed-in', to: '/acme/issue/WEB-42' });
    await user.click(input);
    await user.paste('123 456');
    await user.keyboard('{Enter}');
    expect(confirm).toHaveBeenCalledExactlyOnceWith('ana@example.com', '123 456');
    await vi.waitFor(() => expect(onSignedIn).toHaveBeenCalledExactlyOnceWith('/acme/issue/WEB-42'));
    // The next page is loading: the button stays pending.
    expect(screen.getByRole('button', { name: 'Signing in…' }).getAttribute('aria-disabled')).toBe('true');
  });

  it.each([
    [{ kind: 'wrong-code' } as const, "That code doesn't match. Check the email or send a new one."],
    [{ kind: 'expired' } as const, 'This code has expired, send a new one.'],
    [{ kind: 'invalid-code', empty: true } as const, 'Enter the 6-digit code from the email.'],
  ])('puts %o under the field, tied to it, and focuses it', async (outcome, text) => {
    const { input, user } = setup(outcome);
    await user.type(input, '111111{Enter}');
    const message = await screen.findByText(text);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe(message.id);
    expect(document.activeElement).toBe(input);
    expect(screen.getByRole('alert').textContent).toBe('');
  });

  it('announces a failure that is not about the code under the button and keeps the code', async () => {
    const { input, user } = setup({ kind: 'rate-limited', retryAfterSeconds: 120 });
    await user.type(input, '123456{Enter}');
    expect((await screen.findByRole('alert')).textContent).toBe('Too many tries. Try again in 2 minutes.');
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(input.value).toBe('123456');
  });

  it('hands invite-only to the screen', async () => {
    const { onInviteOnly, input, user } = setup({ kind: 'invite-only' });
    await user.type(input, '123456{Enter}');
    await vi.waitFor(() => expect(onInviteOnly).toHaveBeenCalledOnce());
  });

  it('shows the pending state and ignores a second submit', async () => {
    const answer = deferred();
    const { confirm, input, user } = setup(answer.promise);
    await user.type(input, '123456{Enter}');
    const button = screen.getByRole('button', { name: 'Signing in…' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(input.readOnly).toBe(true);
    await user.keyboard('{Enter}');
    await user.click(button);
    expect(confirm).toHaveBeenCalledOnce();
    answer.resolve({ kind: 'wrong-code' });
    expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy();
    expect(input.readOnly).toBe(false);
  });
});
