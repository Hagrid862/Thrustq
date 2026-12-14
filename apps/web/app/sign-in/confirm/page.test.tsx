// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SignInConfirmPage, { metadata } from './page';

const token = `${'x'.repeat(40)}abc`;

function stubApi(redirectPath: string | null) {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ status: 'signed_in', redirectPath }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

describe('the magic-link page', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('sends no Referer and asks not to be indexed', () => {
    expect(metadata.referrer).toBe('no-referrer');
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it('renders in the auth split layout and calls nothing until the button is pressed', async () => {
    const fetch = stubApi(null);
    window.history.replaceState(null, '', `/sign-in/confirm#token=${token}`);
    render(<SignInConfirmPage />);
    expect(screen.getByRole('main')).toBeTruthy();
    expect(screen.getAllByRole('region', { name: 'About Thrustq' })).toHaveLength(2);
    const button = await screen.findByRole('button', { name: 'Sign in' });
    await vi.waitFor(() => expect(button.getAttribute('aria-disabled')).not.toBe('true'));
    expect(fetch).not.toHaveBeenCalled();

    await userEvent.setup().click(button);
    expect(fetch).toHaveBeenCalledOnce();
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe('/api/auth/sign-in/confirm');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ token });
  });
});
