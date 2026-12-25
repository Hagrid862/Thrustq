// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../api/client';
import { ApiRequestError } from '../api/error';
import { clearToasts, getToasts } from '../toast';
import { discardedText, noteDiscarded, takeDiscarded } from './forget-others';
import { checkSession, SessionGate } from './session-gate';
import { announceSignOut } from './sign-out-state';

describe('SessionGate', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders at once, without waiting for the check', () => {
    const check = vi.fn(() => new Promise<never>(() => {}));
    render(<SessionGate check={check}>Issues</SessionGate>);
    expect(screen.getByText('Issues')).toBeTruthy();
    expect(check).toHaveBeenCalledOnce();
  });

  it('asks for sign-in when the session check answers 401', async () => {
    const onUnauthorized = vi.fn();
    const api = createApiClient({ fetch: async () => new Response(null, { status: 401 }), onUnauthorized });
    const check = () => api('get', '/api/auth/me');
    render(<SessionGate check={check}>Issues</SessionGate>);
    await vi.waitFor(() => expect(onUnauthorized).toHaveBeenCalledOnce());
  });

  it('sends someone in no workspace to the start page, where the first run is', async () => {
    const navigate = vi.fn();
    const check = async () => ({ workspace: null });
    render(
      <SessionGate check={check} navigate={navigate}>
        Issues
      </SessionGate>,
    );
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith('/'));
  });

  it('leaves someone with a workspace where they are', async () => {
    const navigate = vi.fn();
    const check = vi.fn(async () => ({ workspace: { slug: 'acme' } }));
    render(
      <SessionGate check={check} navigate={navigate}>
        Issues
      </SessionGate>,
    );
    await vi.waitFor(() => expect(check).toHaveBeenCalledOnce());
    expect(navigate).not.toHaveBeenCalled();
  });

  it('tells a person in a workspace, once, of changes that were deleted unsent', async () => {
    noteDiscarded(2);
    const check = async () => ({ workspace: { slug: 'acme' } });
    render(
      <SessionGate check={check} keepShell={vi.fn()}>
        Issues
      </SessionGate>,
    );
    await vi.waitFor(() => expect(getToasts().map((entry) => entry.text)).toEqual([discardedText(2)]));
    expect(takeDiscarded()).toBe(0);
    clearToasts();
  });

  it('leaves that to the start page for someone in no workspace', async () => {
    noteDiscarded(1);
    const navigate = vi.fn();
    render(
      <SessionGate check={async () => ({ workspace: null })} navigate={navigate}>
        Issues
      </SessionGate>,
    );
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledOnce());
    expect(getToasts()).toEqual([]);
    expect(takeDiscarded()).toBe(1);
  });

  it('keeps the app for an offline reload only once the session is confirmed (#457)', async () => {
    const keepShell = vi.fn();
    const render1 = (check: () => Promise<unknown>) =>
      render(
        <SessionGate check={check} navigate={vi.fn()} keepShell={keepShell}>
          Issues
        </SessionGate>,
      );

    render1(async () => ({ workspace: { slug: 'acme' } }));
    await vi.waitFor(() => expect(keepShell).toHaveBeenCalledOnce());
    cleanup();

    // Signed out (the client is already on its way to sign-in), in no workspace, or offline: nothing is kept.
    keepShell.mockClear();
    for (const check of [
      async () => Promise.reject(new ApiRequestError('Sign in', { code: 'unauthorized', status: 401 })),
      async () => ({ workspace: null }),
      async () => Promise.reject(new ApiRequestError('Offline', { code: 'network_error', status: 0 })),
    ]) {
      render1(check);
      await new Promise((resolve) => setTimeout(resolve, 0));
      cleanup();
    }
    expect(keepShell).not.toHaveBeenCalled();
  });

  it('goes to sign-in when another tab signs out', async () => {
    const navigate = vi.fn();
    const check = async () => ({ workspace: { slug: 'acme' } });
    render(
      <SessionGate check={check} navigate={navigate}>
        Issues
      </SessionGate>,
    );
    // `storage` fires in the other tabs only: deliver it by hand, as the browser would.
    announceSignOut();
    window.dispatchEvent(
      new StorageEvent('storage', { key: 'thrustq:signed-out', newValue: localStorage.getItem('thrustq:signed-out') }),
    );
    expect(navigate).toHaveBeenCalledExactlyOnceWith('/sign-in');
  });

  it('ignores other changes of storage', () => {
    const navigate = vi.fn();
    render(
      <SessionGate check={async () => ({ workspace: { slug: 'acme' } })} navigate={navigate}>
        Issues
      </SessionGate>,
    );
    window.dispatchEvent(new StorageEvent('storage', { key: 'thrustq:workspace:acme', newValue: 'x' }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'thrustq:signed-out', newValue: null }));
    expect(navigate).not.toHaveBeenCalled();
  });

  it('stays open when the API cannot be reached', async () => {
    const report = vi.fn();
    vi.stubGlobal('reportError', report);
    const check = vi.fn(async () => {
      throw new ApiRequestError('The server could not be reached', { code: 'network_error', status: 0 });
    });
    render(<SessionGate check={check}>Issues</SessionGate>);
    await vi.waitFor(() => expect(check).toHaveBeenCalledOnce());
    expect(screen.getByText('Issues')).toBeTruthy();
    expect(report).not.toHaveBeenCalled();
  });

  it('reports a bug in the check instead of hiding it', async () => {
    const report = vi.fn();
    vi.stubGlobal('reportError', report);
    const bug = new TypeError('oops');
    const check = async () => {
      throw bug;
    };
    render(<SessionGate check={check}>Issues</SessionGate>);
    await vi.waitFor(() => expect(report).toHaveBeenCalledExactlyOnceWith(bug));
  });

  it('logs the bug where there is no global reportError', async () => {
    vi.stubGlobal('reportError', undefined);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const bug = new TypeError('oops');
    const check = async () => {
      throw bug;
    };
    render(<SessionGate check={check}>Issues</SessionGate>);
    await vi.waitFor(() => expect(log).toHaveBeenCalledExactlyOnceWith(bug));
    log.mockRestore();
  });

  describe('checkSession', () => {
    afterEach(() => localStorage.clear());

    it('revokes the session an offline sign-out left open before it asks who is signed in', async () => {
      localStorage.setItem('thrustq:sign-out-pending', '1');
      const fetch = vi.fn<typeof globalThis.fetch>(async (input) =>
        String(input) === '/api/auth/sign-out'
          ? Response.json({ status: 'signed_out' })
          : Response.json({ user: {}, workspace: null }),
      );
      vi.stubGlobal('fetch', fetch);
      await checkSession();
      expect(fetch.mock.calls.map(([input]) => String(input))).toEqual(['/api/auth/sign-out', '/api/auth/me']);
      expect(localStorage.getItem('thrustq:sign-out-pending')).toBeNull();
    });

    it('only asks who is signed in when no sign-out is pending', async () => {
      const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ user: {}, workspace: null }));
      vi.stubGlobal('fetch', fetch);
      await checkSession();
      expect(fetch.mock.calls.map(([input]) => String(input))).toEqual(['/api/auth/me']);
    });
  });
});
