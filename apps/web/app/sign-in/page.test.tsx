// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SignInPage from './page';

/** `GET /api/auth/me` answers 401 (signed out); the sign-in request answers `email_sent`. */
function stubApi() {
  const fetch = vi.fn<typeof globalThis.fetch>(async (url) =>
    url === '/api/auth/me'
      ? Response.json({ code: 'unauthorized', message: 'm', requestId: 'r' }, { status: 401 })
      : Response.json({ status: 'email_sent' }),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

async function open(searchParams: Record<string, string | string[]>) {
  // The 401 of `GET /api/auth/me` redirects nowhere on the sign-in pages.
  window.history.replaceState(null, '', '/sign-in');
  render(await SignInPage({ searchParams: Promise.resolve(searchParams) }));
}

async function sentBody(fetch: ReturnType<typeof stubApi>) {
  const user = userEvent.setup();
  await user.type(screen.getByRole('textbox', { name: 'Email' }), 'ana@example.com{Enter}');
  await screen.findByRole('heading', { name: 'Check your email' });
  const call = fetch.mock.calls.find(([url]) => url === '/api/auth/sign-in');
  return JSON.parse(String(call?.[1]?.body));
}

describe('the sign-in page', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('draws the split layout: lockup, form, footer, the brand panel and the phone hero', async () => {
    stubApi();
    await open({});
    expect(screen.getByRole('main')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Sign in to Thrustq' })).toBeTruthy();
    expect(screen.getAllByRole('region', { name: 'About Thrustq' })).toHaveLength(2);
    expect(screen.getByRole('contentinfo').textContent).toMatch(/15 minutes/);
  });

  it('carries a valid returnTo with the request', async () => {
    const fetch = stubApi();
    await open({ returnTo: '/acme/issue/WEB-42?tab=activity' });
    expect(await sentBody(fetch)).toEqual({
      email: 'ana@example.com',
      redirectPath: '/acme/issue/WEB-42?tab=activity',
    });
  });

  it.each([['//evil.example'], ['https://evil.example'], ['/sign-in'], [['/a', '/b']]])(
    'drops a returnTo it refuses (%j)',
    async (returnTo) => {
      const fetch = stubApi();
      await open({ returnTo });
      expect(await sentBody(fetch)).toEqual({ email: 'ana@example.com' });
    },
  );
});
