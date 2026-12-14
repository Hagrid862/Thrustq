// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SignInConfirmOutcome } from '../lib/auth/sign-in-confirm';
import { SignInConfirm } from './sign-in-confirm';

const token = `${'a'.repeat(40)}-_b`;

function open(hash: string, answer: SignInConfirmOutcome | Promise<SignInConfirmOutcome> = { kind: 'expired' }) {
  window.history.replaceState({ kept: true }, '', `/sign-in/confirm${hash}`);
  const confirm = vi.fn(async () => answer);
  const navigate = vi.fn();
  render(<SignInConfirm confirm={confirm} navigate={navigate} />);
  return { confirm, navigate, user: userEvent.setup() };
}

const signInButton = () => screen.findByRole('button', { name: 'Sign in' });

describe('SignInConfirm', () => {
  afterEach(cleanup);

  it('signs nobody in on load: it only shows the button', async () => {
    const { confirm, navigate } = open(`#token=${token}`);
    const button = await signInButton();
    await vi.waitFor(() => expect(button.getAttribute('aria-disabled')).not.toBe('true'));
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in to Thrustq' })).toBeTruthy();
    expect(confirm).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('keeps the token when React runs the effect twice (StrictMode, as under `next dev`)', async () => {
    window.history.replaceState(null, '', `/sign-in/confirm#token=${token}`);
    const confirm = vi.fn(async (): Promise<SignInConfirmOutcome> => ({ kind: 'expired' }));
    render(
      <StrictMode>
        <SignInConfirm confirm={confirm} />
      </StrictMode>,
    );
    const button = await signInButton();
    expect(screen.queryByRole('heading', { name: "This link doesn't work" })).toBeNull();
    expect(window.location.hash).toBe('');
    await userEvent.setup().click(button);
    expect(confirm).toHaveBeenCalledExactlyOnceWith(token);
  });

  it('takes the token out of the address and the history entry once read', async () => {
    open(`#token=${token}`);
    await vi.waitFor(() => expect(window.location.hash).toBe(''));
    expect(window.location.pathname).toBe('/sign-in/confirm');
    expect(window.history.state).toEqual({ kept: true });
  });

  it('POSTs the token when the button is pressed, once, and opens the page the API names', async () => {
    let resolve!: (outcome: SignInConfirmOutcome) => void;
    const { confirm, navigate, user } = open(
      `#token=${token}`,
      new Promise((done) => {
        resolve = done;
      }),
    );
    const button = await signInButton();
    await vi.waitFor(() => expect(button.getAttribute('aria-disabled')).not.toBe('true'));
    await user.click(button);
    expect(confirm).toHaveBeenCalledExactlyOnceWith(token);
    const pending = screen.getByRole('button', { name: 'Signing in…' });
    expect(pending.getAttribute('aria-disabled')).toBe('true');
    await user.click(pending);
    expect(confirm).toHaveBeenCalledOnce();
    resolve({ kind: 'signed-in', to: '/acme/issue/WEB-42' });
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith('/acme/issue/WEB-42'));
  });

  it('shows "This link has expired" with a way to send a new one', async () => {
    const { user } = open(`#token=${token}`, { kind: 'expired' });
    await user.click(await signInButton());
    const heading = await screen.findByRole('heading', { level: 1, name: 'This link has expired' });
    expect(document.activeElement).toBe(heading);
    expect(screen.getByRole('link', { name: 'Send a new link' }).getAttribute('href')).toBe('/sign-in');
  });

  it('shows the invite-only state', async () => {
    const { user } = open(`#token=${token}`, { kind: 'invite-only' });
    await user.click(await signInButton());
    expect(await screen.findByRole('heading', { level: 1, name: 'Thrustq is invite-only for now' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Use a different email' }).getAttribute('href')).toBe('/sign-in');
  });

  it.each(['', '#token=cut-off', '#something-else'])(
    'says a link without a whole token (%j) does not work',
    async (hash) => {
      const { confirm } = open(hash);
      expect(await screen.findByRole('heading', { level: 1, name: "This link doesn't work" })).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Send a new link' })).toBeTruthy();
      expect(confirm).not.toHaveBeenCalled();
    },
  );

  it('announces a failure under the button and lets the person try again', async () => {
    const { confirm, user } = open(`#token=${token}`, { kind: 'offline' });
    await user.click(await signInButton());
    expect((await screen.findByRole('alert')).textContent).toMatch(/Can't reach Thrustq/);
    await user.click(await signInButton());
    expect(confirm).toHaveBeenCalledTimes(2);
  });
});
