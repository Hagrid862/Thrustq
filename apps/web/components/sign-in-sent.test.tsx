// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SignInConfirmOutcome } from '../lib/auth/sign-in-confirm';
import type { SignInRequestOutcome } from '../lib/auth/sign-in-request';
import { forgetInvitationToken, rememberInvitationToken } from '../lib/invitation/pending';
import { RESEND_DELAY_SECONDS, SignInSent } from './sign-in-sent';

function setup({
  request = async (): Promise<SignInRequestOutcome> => ({ kind: 'sent', email: 'ana@example.com' }),
  confirm = async (): Promise<SignInConfirmOutcome> => ({ kind: 'wrong-code' }),
  returnTo = '/acme/my-issues',
} = {}) {
  const props = {
    onChangeEmail: vi.fn(),
    onSignedIn: vi.fn(),
    onInviteOnly: vi.fn(),
    request: vi.fn(request),
    confirm: vi.fn(confirm),
  };
  render(<SignInSent email="ana@example.com" returnTo={returnTo} {...props} />);
  return { ...props, user: userEvent.setup({ advanceTimers: vi.advanceTimersByTime }) };
}

const wait = (seconds: number) => act(() => vi.advanceTimersByTime(seconds * 1000));
const resendButton = () => screen.getByRole('button', { name: /^Resend link/ });

describe('SignInSent', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('names the address the email went to and how long it works, and focuses the code field', async () => {
    const { onChangeEmail, user } = setup();
    const heading = screen.getByRole('heading', { level: 1, name: 'Check your email' });
    expect(heading).toBeTruthy();
    const code = screen.getByRole('textbox', { name: 'Sign-in code' });
    expect(document.activeElement).toBe(code);
    // Read with the field, since focus no longer lands on the title.
    const description = document.getElementById(code.getAttribute('aria-describedby') ?? '');
    expect(description?.textContent).toMatch(/sign-in link and code to ana@example\.com/);
    expect(document.body.textContent).toMatch(/sign-in link and code to ana@example\.com\./);
    expect(document.body.textContent).toMatch(/They work for 15 minutes/);
    await user.click(screen.getByRole('button', { name: 'Use a different email' }));
    expect(onChangeEmail).toHaveBeenCalledOnce();
  });

  it('signs in with the code and the address in memory', async () => {
    const { confirm, onSignedIn, user } = setup({
      confirm: async () => ({ kind: 'signed-in', to: '/acme/my-issues' }),
    });
    await user.type(screen.getByRole('textbox', { name: 'Sign-in code' }), '123456{Enter}');
    expect(confirm).toHaveBeenCalledWith('ana@example.com', '123456');
    await vi.waitFor(() => expect(onSignedIn).toHaveBeenCalledWith('/acme/my-issues'));
  });

  it('offers "Resend link" only after a short delay', async () => {
    const { request, user } = setup();
    expect(resendButton().textContent).toBe('Resend link in 0:30');
    expect(resendButton().getAttribute('aria-disabled')).toBe('true');
    await user.click(resendButton());
    expect(request).not.toHaveBeenCalled();
    await wait(10);
    expect(resendButton().textContent).toBe('Resend link in 0:20');
    await wait(RESEND_DELAY_SECONDS - 10);
    expect(resendButton().textContent).toBe('Resend link');
    expect(resendButton().getAttribute('aria-disabled')).not.toBe('true');
  });

  it('sends the invitation token again with "Resend link" when sign-in returns to the invitation (F3)', async () => {
    const token = `${'a'.repeat(40)}-_b`;
    rememberInvitationToken(token);
    try {
      const { request, user } = setup({ returnTo: '/invite' });
      await wait(RESEND_DELAY_SECONDS);
      await user.click(resendButton());
      expect(request).toHaveBeenCalledExactlyOnceWith('ana@example.com', '/invite', undefined, token);
    } finally {
      forgetInvitationToken();
    }
  });

  it('sends a new email with the same address and returnTo, clears the old code and waits again', async () => {
    const { request, user } = setup();
    const input = screen.getByRole('textbox', { name: 'Sign-in code' }) as HTMLInputElement;
    await user.type(input, '111111{Enter}');
    expect(await screen.findByText(/That code doesn't match/)).toBeTruthy();
    await wait(RESEND_DELAY_SECONDS);
    await user.click(resendButton());
    expect(request).toHaveBeenCalledExactlyOnceWith('ana@example.com', '/acme/my-issues');
    expect((await screen.findByRole('status')).textContent).toBe(
      'We sent a new link and code. The old ones no longer work.',
    );
    const fresh = screen.getByRole('textbox', { name: 'Sign-in code' }) as HTMLInputElement;
    expect(fresh.value).toBe('');
    expect(fresh.getAttribute('aria-invalid')).toBeNull();
    expect(resendButton().getAttribute('aria-disabled')).toBe('true');
  });

  it('respects a rate limit: says how long and keeps the button waiting that long', async () => {
    const { request, user } = setup({ request: async () => ({ kind: 'rate-limited', retryAfterSeconds: 300 }) });
    await wait(RESEND_DELAY_SECONDS);
    await user.click(resendButton());
    expect((await screen.findByRole('status')).textContent).toBe('Too many sign-in requests. Try again in 5 minutes.');
    expect(resendButton().textContent).toBe('Resend link in 5:00');
    await user.click(resendButton());
    expect(request).toHaveBeenCalledOnce();
  });

  it('announces a resend that failed and lets the person try again', async () => {
    const { request, user } = setup({ request: async () => ({ kind: 'offline' }) });
    await wait(RESEND_DELAY_SECONDS);
    await user.click(resendButton());
    expect((await screen.findByRole('status')).textContent).toMatch(/Can't reach Thrustq/);
    await user.click(resendButton());
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('hands invite-only from a resend or a code to the screen', async () => {
    const { onInviteOnly, user } = setup({
      request: async () => ({ kind: 'invite-only', email: 'ana@example.com' }),
      confirm: async () => ({ kind: 'invite-only' }),
    });
    await user.type(screen.getByRole('textbox', { name: 'Sign-in code' }), '123456{Enter}');
    await vi.waitFor(() => expect(onInviteOnly).toHaveBeenCalledOnce());
    await wait(RESEND_DELAY_SECONDS);
    await user.click(resendButton());
    await vi.waitFor(() => expect(onInviteOnly).toHaveBeenCalledTimes(2));
  });
});
