// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import InvitePage, { metadata } from './page';

const token = `${'x'.repeat(40)}abc`;
const id = '0198f3a0-0000-7000-8000-000000000001';

describe('the invitation page', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('sends no Referer and asks not to be indexed', () => {
    expect(metadata.referrer).toBe('no-referrer');
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it('renders in the auth split layout, looks the invitation up with the token in the body, and accepts nothing', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (input) =>
      String(input) === '/api/auth/me'
        ? Response.json({ code: 'unauthorized', message: 'm', requestId: 'r' }, { status: 401 })
        : Response.json({
            status: 'pending',
            invitation: {
              kind: 'link',
              workspace: { id, name: 'Acme', slug: 'acme' },
              role: 'member',
              team: null,
              project: null,
              invitedBy: { name: null, email: 'ana@example.com' },
              emailHint: null,
              expiresAt: '2026-12-17T10:00:00.000Z',
            },
          }),
    );
    vi.stubGlobal('fetch', fetch);
    window.history.replaceState(null, '', `/invite#token=${token}`);
    render(<InvitePage />);
    expect(screen.getByRole('main')).toBeTruthy();
    expect(await screen.findByRole('heading', { level: 1, name: 'Join Acme' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Sign in to accept' }).getAttribute('href')).toBe(
      '/sign-in?returnTo=%2Finvite',
    );
    const calls = fetch.mock.calls.map(([url, init]) => [String(url), init?.method, init?.body]);
    expect(calls).toContainEqual(['/api/invitations/lookup', 'POST', JSON.stringify({ token })]);
    expect(calls.some(([url]) => url === '/api/invitations/accept')).toBe(false);
    // The 401 of the session check did not send the person to sign-in: the invitation is shown first.
    expect(window.location.pathname).toBe('/invite');
    expect(JSON.stringify(calls)).not.toContain(`?token`);
  });
});
