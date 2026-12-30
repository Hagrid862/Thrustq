// @vitest-environment jsdom

import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { UserSession } from '@thrustq/shared';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api/client';
import { ApiRequestError } from '../lib/api/error';
import { redirectToSignIn } from '../lib/auth/redirect';
import { deviceName } from '../lib/session/sessions';
import { StoreProvider } from '../lib/store/hooks';
import { sidebarStore } from '../lib/store/sidebar-fixture';
import { toast } from '../lib/toast';
import { SessionsPage } from './sessions-page';

const InStore = ({ children }: { children: ReactNode }) => (
  <StoreProvider store={sidebarStore()}>{children}</StoreProvider>
);

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/settings/sessions',
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock('../lib/api/client', () => ({ api: vi.fn() }));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));
vi.mock('../lib/sync/provider', async (original) => ({
  ...(await original<typeof import('../lib/sync/provider')>()),
  useConnectionGuard: () => ({ online: true, unavailable: undefined }),
}));

const apiMock = vi.mocked(api) as unknown as ReturnType<typeof vi.fn>;
const CHROME_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
const SAFARI_PHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1';

const session = (id: string, overrides: Partial<UserSession>): UserSession => ({
  id,
  userAgent: CHROME_MAC,
  createdAt: new Date(Date.now() - 86_400_000).toISOString(),
  lastUsedAt: new Date(Date.now() - 7_200_000).toISOString(),
  expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
  current: false,
  ...overrides,
});
const HERE = '0193f300-0000-7000-8000-000000000001';
const THERE = '0193f300-0000-7000-8000-000000000002';

type Options = { path?: { sessionId: string } };

/** Runs `run` with a location that records a redirect: jsdom can't navigate. */
function redirects(run: () => void) {
  const replace = vi.fn();
  const real = window.location;
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { pathname: '/acme', search: '', hash: '', replace },
  });
  run();
  Object.defineProperty(window, 'location', { configurable: true, value: real });
  return replace;
}

/** As the browser does for a page restored by Back: the redirect module may navigate again. */
function restorePage() {
  const event = new Event('pageshow');
  Object.defineProperty(event, 'persisted', { value: true });
  window.dispatchEvent(event);
}

function server({ failEndAll = false, signedOutAlready = false } = {}) {
  apiMock.mockImplementation(async (method: string, path: string, options?: Options) => {
    if (method === 'get' && path === '/api/auth/sessions') {
      return { sessions: [session(HERE, { current: true }), session(THERE, { userAgent: SAFARI_PHONE })] };
    }
    if (method === 'delete' && path === '/api/auth/sessions/{sessionId}') {
      return { status: 'revoked', signedOut: options?.path?.sessionId === HERE };
    }
    if (method === 'delete' && path === '/api/auth/sessions') {
      if (failEndAll) throw new ApiRequestError('down', { code: 'network_error', status: 0 });
      if (signedOutAlready) throw new ApiRequestError('gone', { code: 'unauthorized', status: 401 });
      return { status: 'signed_out' };
    }
    throw new Error(`unexpected ${method} ${path}`);
  });
}

const rows = async () => within(await screen.findByRole('list', { name: 'Your sessions' })).getAllByRole('listitem');

describe('SessionsPage', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('lists the sessions, marks this device and offers to sign out only the others', async () => {
    server();
    render(<SessionsPage />, { wrapper: InStore });
    const [here, there] = await rows();
    expect(here?.textContent).toContain('Chrome on macOS');
    expect(here?.textContent).toContain('This device');
    expect(within(here as HTMLElement).queryByRole('button')).toBeNull();
    expect(there?.textContent).toContain('Safari on iPhone');
    expect(there?.textContent).toContain('Last active 2 hours ago');
  });

  it('ends another session after the person confirms, and takes it off the list', async () => {
    server();
    const user = userEvent.setup();
    render(<SessionsPage />, { wrapper: InStore });
    await user.click(await screen.findByRole('button', { name: /^Sign out Safari on iPhone/ }));
    expect(apiMock).not.toHaveBeenCalledWith('delete', expect.anything(), expect.anything());
    await user.click(screen.getByRole('button', { name: 'Sign out session' }));
    await waitFor(async () => expect(await rows()).toHaveLength(1));
    expect(apiMock).toHaveBeenCalledWith('delete', '/api/auth/sessions/{sessionId}', { path: { sessionId: THERE } });
    expect(toast).toHaveBeenCalledWith('Signed out Safari on iPhone');
  });

  it('keeps the local copy when the server could not end the sessions, and lets a 401 redirect again', async () => {
    server({ failEndAll: true });
    const user = userEvent.setup();
    const perform = vi.fn();
    render(<SessionsPage prepare={async () => 0} perform={perform} />, { wrapper: InStore });
    await user.click(await screen.findByRole('button', { name: 'Sign out everywhere' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Sign out everywhere' }),
    );
    await waitFor(() => expect(toast).toHaveBeenCalledWith('Needs a connection'));
    expect(perform).not.toHaveBeenCalled();
    // The hold was let go: the redirect runs again.
    expect(redirects(redirectToSignIn)).toHaveBeenCalledTimes(1);
    restorePage();
  });

  it('goes to sign-in when this session turns out to be over already, and keeps the local copy', async () => {
    server({ signedOutAlready: true });
    const user = userEvent.setup();
    const perform = vi.fn();
    render(<SessionsPage prepare={async () => 0} perform={perform} />, { wrapper: InStore });
    await user.click(await screen.findByRole('button', { name: 'Sign out everywhere' }));
    const confirm = within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Sign out everywhere' });
    const replace = vi.fn();
    const real = window.location;
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { pathname: '/acme', search: '', hash: '', replace },
    });
    await user.click(confirm);
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    Object.defineProperty(window, 'location', { configurable: true, value: real });
    expect(perform).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    restorePage();
  });

  // Last: a sign-out that went through keeps holding the redirect, as the page is leaving.
  it('signs out everywhere: warns of unsent changes, ends every session, then deletes the local copy', async () => {
    server();
    const user = userEvent.setup();
    const calls: string[] = [];
    const perform = vi.fn(async (_engine, options?: { end?: () => Promise<boolean> }) => {
      calls.push(
        apiMock.mock.calls.some(([method, path]) => method === 'delete' && path === '/api/auth/sessions')
          ? 'ended first'
          : 'copy first',
      );
      // Another request's 401 must not leave the page while the copy is still here.
      expect(redirects(redirectToSignIn)).not.toHaveBeenCalled();
      expect(await options?.end?.()).toBe(true);
    });
    render(<SessionsPage prepare={async () => 2} countDrafts={async () => 0} perform={perform} />, {
      wrapper: InStore,
    });
    await user.click(await screen.findByRole('button', { name: 'Sign out everywhere' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain('2 unsent changes on this browser will be lost.');
    expect(perform).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Sign out everywhere' }));
    await waitFor(() => expect(perform).toHaveBeenCalledTimes(1));
    expect(calls).toEqual(['ended first']);
  });
});

describe('deviceName', () => {
  it.each([
    [CHROME_MAC, 'Chrome on macOS'],
    [SAFARI_PHONE, 'Safari on iPhone'],
    ['Mozilla/5.0 (Windows NT 10.0) Chrome/140.0 Safari/537.36 Edg/140.0', 'Edge on Windows'],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', 'Firefox on Linux'],
    ['curl/8.7.1', 'curl/8.7.1'],
    [null, 'Unknown device'],
  ])('reads %s as %s', (userAgent, name) => {
    expect(deviceName(userAgent)).toBe(name);
  });
});
