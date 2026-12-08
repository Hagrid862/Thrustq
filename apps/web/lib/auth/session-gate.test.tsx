// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../api/client';
import { ApiRequestError } from '../api/error';
import { SessionGate } from './session-gate';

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
});
