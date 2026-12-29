// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SignInRequestOutcome } from '../lib/auth/sign-in-request';
import { requestSignIn } from '../lib/auth/sign-in-request';
import { forgetInvitationToken, rememberInvitationToken } from '../lib/invitation/pending';
import { SignInEmailForm } from './sign-in-email-form';

function deferred() {
  let resolve!: (outcome: SignInRequestOutcome) => void;
  const promise = new Promise<SignInRequestOutcome>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function setup(request = vi.fn(requestSignIn), props: Partial<Parameters<typeof SignInEmailForm>[0]> = {}) {
  const onDone = vi.fn();
  render(<SignInEmailForm returnTo="/acme/my-issues" onDone={onDone} request={request} {...props} />);
  return { onDone, request, input: screen.getByRole('textbox', { name: 'Email' }), user: userEvent.setup() };
}

describe('SignInEmailForm', () => {
  afterEach(cleanup);

  describe('coming from an invitation (F3)', () => {
    const token = `${'a'.repeat(40)}-_b`;
    afterEach(forgetInvitationToken);

    it('sends the kept invitation token with the request, when sign-in returns to the invitation page', async () => {
      rememberInvitationToken(token);
      const request = vi.fn(async () => ({ kind: 'sent', email: 'ben@example.com' }) as const);
      const { input, user } = setup(request, { returnTo: '/invite' });
      await user.type(input, 'ben@example.com{Enter}');
      expect(request).toHaveBeenCalledExactlyOnceWith('ben@example.com', '/invite', undefined, token);
    });

    it('sends no token for any other page, even with one kept', async () => {
      rememberInvitationToken(token);
      const request = vi.fn(async () => ({ kind: 'sent', email: 'ben@example.com' }) as const);
      const { input, user } = setup(request);
      await user.type(input, 'ben@example.com{Enter}');
      expect(request).toHaveBeenCalledExactlyOnceWith('ben@example.com', '/acme/my-issues');
    });

    it('sends none when none is kept', async () => {
      const request = vi.fn(async () => ({ kind: 'sent', email: 'ben@example.com' }) as const);
      const { input, user } = setup(request, { returnTo: '/invite' });
      await user.type(input, 'ben@example.com{Enter}');
      expect(request).toHaveBeenCalledExactlyOnceWith('ben@example.com', '/invite');
    });
  });

  it('labels the field and gives a browser what it needs to fill it', () => {
    const { input } = setup();
    expect(input.getAttribute('type')).toBe('email');
    expect(input.getAttribute('autocomplete')).toBe('email');
    expect(input.closest('form')?.noValidate).toBe(true);
  });

  it('checks the address when the form is sent, not while typing', async () => {
    const request = vi.fn(async () => ({ kind: 'invalid-email', empty: false }) as const);
    const { input, user } = setup(request);
    await user.type(input, 'ana@');
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(screen.queryByText(/valid email address/)).toBeNull();
    await user.keyboard('{Enter}');
    const message = await screen.findByText('Enter a valid email address, like name@example.com.');
    expect(request).toHaveBeenCalledWith('ana@', '/acme/my-issues');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')?.split(' ')).toContain(message.id);
    expect(document.activeElement).toBe(input);
    // Typing again doesn't re-check.
    await user.type(input, 'example.com');
    expect(request).toHaveBeenCalledOnce();
  });

  it('asks for an address when the field is empty, without a request', async () => {
    const { request, user, onDone } = setup();
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Enter your email address.')).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
    expect(await request.mock.results[0]?.value).toEqual({ kind: 'invalid-email', empty: true });
  });

  it('submits with Enter, shows the pending state and ignores a second submit', async () => {
    const answer = deferred();
    const request = vi.fn(() => answer.promise);
    const { input, user, onDone } = setup(request);
    await user.type(input, 'ana@example.com{Enter}');
    const button = screen.getByRole('button', { name: 'Sending…' });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(input.hasAttribute('readonly')).toBe(true);
    expect(input.closest('form')?.getAttribute('aria-busy')).toBe('true');
    await user.keyboard('{Enter}');
    await user.click(button);
    expect(request).toHaveBeenCalledOnce();
    answer.resolve({ kind: 'sent', email: 'ana@example.com' });
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledWith({ kind: 'sent', email: 'ana@example.com' }));
    expect(screen.getByRole('button', { name: 'Continue' })).toBeTruthy();
  });

  it('moves on for invite-only', async () => {
    const request = vi.fn(async () => ({ kind: 'invite-only', email: 'ana@example.com' }) as const);
    const { input, user, onDone } = setup(request);
    await user.type(input, 'ana@example.com{Enter}');
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledWith({ kind: 'invite-only', email: 'ana@example.com' }));
  });

  it.each([
    [{ kind: 'rate-limited', retryAfterSeconds: 90 }, 'Too many sign-in requests. Try again in 2 minutes.'],
    [
      { kind: 'rate-limited', retryAfterSeconds: undefined },
      'Too many sign-in requests. Wait a few minutes and try again.',
    ],
    [{ kind: 'not-sent' }, "The email couldn't be sent. Try again."],
    [{ kind: 'offline' }, "Can't reach Thrustq. Check your connection and try again."],
    [{ kind: 'failed' }, 'Something went wrong. Try again.'],
  ] as const)('announces %o under the button and keeps the address', async (outcome, text) => {
    const request = vi.fn(async () => outcome);
    const { input, user, onDone } = setup(request);
    await user.type(input, 'ana@example.com{Enter}');
    await vi.waitFor(() => expect(screen.getByRole('alert').textContent).toBe(text));
    expect((input as HTMLInputElement).value).toBe('ana@example.com');
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
    // The next try clears the message while it runs.
    request.mockImplementation(() => new Promise(() => {}));
    await user.keyboard('{Enter}');
    expect(screen.getByRole('alert').textContent).toBe('');
  });

  it('fills in and focuses the address when the person comes back to change it', () => {
    const { input } = setup(undefined, { defaultEmail: 'ana@example.com', autoFocus: true });
    expect((input as HTMLInputElement).value).toBe('ana@example.com');
    expect(document.activeElement).toBe(input);
  });
});
