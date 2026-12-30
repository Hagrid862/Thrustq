// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SignInScreen } from './sign-in-screen';

const signedOut = () => Promise.reject(new Error('401'));

function stubSignIn(status: 'email_sent' | 'invite_only') {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ status }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

describe('SignInScreen', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('sends someone already signed in on to the page they wanted', async () => {
    const navigate = vi.fn();
    render(<SignInScreen returnTo="/acme/issue/WEB-42" check={async () => ({})} navigate={navigate} />);
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith('/acme/issue/WEB-42'));
  });

  it('opens with the email field focused', () => {
    render(<SignInScreen returnTo="/" check={signedOut} />);
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Email' }));
  });

  it('stays on the form without a session', async () => {
    const navigate = vi.fn();
    const check = vi.fn(signedOut);
    render(<SignInScreen returnTo="/" check={check} navigate={navigate} />);
    await vi.waitFor(() => expect(check).toHaveBeenCalled());
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in to Thrustq' })).toBeTruthy();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('calls POST /api/auth/sign-in and shows "Check your email", keeping the address and returnTo', async () => {
    const fetch = stubSignIn('email_sent');
    const user = userEvent.setup();
    render(<SignInScreen returnTo="/acme/my-issues" check={signedOut} />);
    await user.type(screen.getByRole('textbox', { name: 'Email' }), 'Ana@Example.com{Enter}');
    await screen.findByRole('heading', { level: 1, name: 'Check your email' });
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Sign-in code' }));
    expect(screen.getByText('ana@example.com')).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith('/api/auth/sign-in', expect.objectContaining({ method: 'POST' }));
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({
      email: 'ana@example.com',
      redirectPath: '/acme/my-issues',
    });

    await user.click(screen.getByRole('button', { name: 'Use a different email' }));
    const input = screen.getByRole('textbox', { name: 'Email' });
    expect((input as HTMLInputElement).value).toBe('ana@example.com');
    expect(document.activeElement).toBe(input);
  });

  it('shows the invite-only state and leads back to the form', async () => {
    stubSignIn('invite_only');
    const user = userEvent.setup();
    render(<SignInScreen returnTo="/" check={signedOut} />);
    await user.type(screen.getByRole('textbox', { name: 'Email' }), 'ana@example.com{Enter}');
    const heading = await screen.findByRole('heading', { level: 1, name: 'Thrustq is invite-only for now' });
    expect(document.activeElement).toBe(heading);
    expect(screen.getByText(/Ask someone to invite you/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Use a different email' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in to Thrustq' })).toBeTruthy();
  });

  it('signs in with the code from "Check your email" and opens the page the API names', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (url) =>
      url === '/api/auth/sign-in'
        ? Response.json({ status: 'email_sent' })
        : Response.json({ status: 'signed_in', redirectPath: '/acme/issue/WEB-42' }),
    );
    vi.stubGlobal('fetch', fetch);
    const navigate = vi.fn();
    const user = userEvent.setup();
    render(<SignInScreen returnTo="/acme/issue/WEB-42" check={signedOut} navigate={navigate} />);
    await user.type(screen.getByRole('textbox', { name: 'Email' }), 'ana@example.com{Enter}');
    await user.type(await screen.findByRole('textbox', { name: 'Sign-in code' }), '123 456{Enter}');
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith('/acme/issue/WEB-42'));
    const confirm = fetch.mock.calls.find(([url]) => url === '/api/auth/sign-in/confirm');
    expect(JSON.parse(String(confirm?.[1]?.body))).toEqual({ email: 'ana@example.com', code: '123456' });
    // The address never went into the URL.
    expect(window.location.href).not.toMatch(/ana/);
  });

  it('shows the invite-only state when the code finds the address may no longer sign in', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        Response.json({ status: url === '/api/auth/sign-in' ? 'email_sent' : 'invite_only' }),
      ),
    );
    const user = userEvent.setup();
    render(<SignInScreen returnTo="/" check={signedOut} navigate={vi.fn()} />);
    await user.type(screen.getByRole('textbox', { name: 'Email' }), 'ana@example.com{Enter}');
    await user.type(await screen.findByRole('textbox', { name: 'Sign-in code' }), '123456{Enter}');
    expect(await screen.findByRole('heading', { level: 1, name: 'Thrustq is invite-only for now' })).toBeTruthy();
  });
});
