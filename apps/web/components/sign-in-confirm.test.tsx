// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SignInConfirmOutcome, SignInLinkOutcome } from '../lib/auth/sign-in-confirm';
import { SignInConfirm } from './sign-in-confirm';

const token = `${'a'.repeat(40)}-_b`;

const own: SignInLinkOutcome = { kind: 'valid', email: 'bo@example.test', signedInAs: null };
const other: SignInLinkOutcome = { kind: 'valid', email: 'bo@example.test', signedInAs: 'ana@example.test' };

function open(
  hash: string,
  answer: SignInConfirmOutcome | Promise<SignInConfirmOutcome> = { kind: 'expired' },
  link: SignInLinkOutcome = own,
) {
  window.history.replaceState({ kept: true }, '', `/sign-in/confirm${hash}`);
  const confirm = vi.fn(async () => answer);
  const describe = vi.fn(async () => link);
  const navigate = vi.fn();
  render(<SignInConfirm confirm={confirm} describe={describe} navigate={navigate} />);
  return { confirm, describe, navigate, user: userEvent.setup() };
}

/** The button, once the page knows whose the link is and it can be pressed. */
const ready = async (name: string) => {
  const button = await screen.findByRole('button', { name });
  await vi.waitFor(() => expect(button.getAttribute('aria-disabled')).not.toBe('true'));
  return button;
};
const signInButton = () => ready('Sign in');

describe('SignInConfirm', () => {
  afterEach(cleanup);

  it('signs nobody in on load: it only names the account and shows the button', async () => {
    const { confirm, describe: asked, navigate } = open(`#token=${token}`);
    await signInButton();
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in to Thrustq' })).toBeTruthy();
    expect(screen.getByText('bo@example.test')).toBeTruthy();
    expect(asked).toHaveBeenCalledExactlyOnceWith(token);
    expect(confirm).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('keeps the token when React runs the effect twice (StrictMode, as under `next dev`)', async () => {
    window.history.replaceState(null, '', `/sign-in/confirm#token=${token}`);
    const confirm = vi.fn(async (): Promise<SignInConfirmOutcome> => ({ kind: 'expired' }));
    const asked = vi.fn(async () => own);
    render(
      <StrictMode>
        <SignInConfirm confirm={confirm} describe={asked} />
      </StrictMode>,
    );
    const button = await signInButton();
    expect(screen.queryByRole('heading', { name: "This link doesn't work" })).toBeNull();
    expect(window.location.hash).toBe('');
    expect(asked).toHaveBeenCalledOnce();
    await userEvent.setup().click(button);
    expect(confirm).toHaveBeenCalledExactlyOnceWith(token, false);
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
    await user.click(button);
    expect(confirm).toHaveBeenCalledExactlyOnceWith(token, false);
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

  it('says which accounts are involved and switches only on "Switch account"', async () => {
    const { confirm, user } = open(`#token=${token}`, { kind: 'signed-in', to: '/' }, other);
    const button = await ready('Switch account');
    const heading = screen.getByRole('heading', { level: 1, name: 'Switch account?' });
    expect(document.activeElement).toBe(heading);
    expect(screen.getByText('ana@example.test')).toBeTruthy();
    expect(screen.getByText('bo@example.test')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Stay signed in' }).getAttribute('href')).toBe('/');
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
    expect(confirm).not.toHaveBeenCalled();

    await user.click(button);
    expect(confirm).toHaveBeenCalledExactlyOnceWith(token, true);
  });

  it('asks about the switch when someone else signed in after the page was opened', async () => {
    const { confirm, user } = open(`#token=${token}`, {
      kind: 'other-account',
      email: 'bo@example.test',
      signedInAs: 'ana@example.test',
    });
    await user.click(await signInButton());
    await user.click(await ready('Switch account'));
    expect(confirm.mock.calls).toEqual([
      [token, false],
      [token, true],
    ]);
  });

  it('shows an expired link without a button to sign in', async () => {
    const { confirm } = open(`#token=${token}`, undefined, { kind: 'expired' });
    expect(await screen.findByRole('heading', { level: 1, name: 'This link has expired' })).toBeTruthy();
    expect(confirm).not.toHaveBeenCalled();
  });

  it('offers no sign-in before it knows the account, and asks again', async () => {
    const {
      confirm,
      describe: asked,
      user,
    } = open(`#token=${token}`, undefined, {
      kind: 'unknown',
      message: "Can't reach Thrustq. Check your connection and try again.",
    });
    const again = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeNull();
    expect((await screen.findByRole('alert')).textContent).toMatch(/Can't reach Thrustq/);
    asked.mockResolvedValue(own);
    await user.click(again);
    await signInButton();
    expect(asked).toHaveBeenCalledTimes(2);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('announces a failure under the button and lets the person try again', async () => {
    const { confirm, user } = open(`#token=${token}`, { kind: 'offline' });
    await user.click(await signInButton());
    expect((await screen.findByRole('alert')).textContent).toMatch(/Can't reach Thrustq/);
    await user.click(await signInButton());
    expect(confirm).toHaveBeenCalledTimes(2);
  });
});
