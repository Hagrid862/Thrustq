// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../lib/api/error';
import { notifyInvitationsChanged } from '../lib/invitation/changes';
import { ANA, WEB } from '../lib/local-db/testing';
import { StoreProvider } from '../lib/store/hooks';
import { sidebarStore, TEAM } from '../lib/store/sidebar-fixture';
import { SyncEngineProvider } from '../lib/sync/provider';
import type { SyncStatus } from '../lib/sync/status';
import { toast } from '../lib/toast';
import { PendingInvitations } from './pending-invitations';

const api = vi.hoisted(() => vi.fn());
vi.mock('../lib/api/client', () => ({ api }));
vi.mock('../lib/toast', () => ({ toast: vi.fn() }));

const online: SyncStatus = { state: 'idle', pending: 0, stopped: null, hasCopy: true };
const offline: SyncStatus = { state: 'offline', pending: 0, stopped: null, hasCopy: true };

const pending = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  kind: 'email',
  email: `${id}@example.test`,
  role: 'member',
  teamId: null,
  projectId: null,
  invitedById: ANA,
  expiresAt: '2099-12-19T12:00:00.000Z',
  createdAt: '2026-12-12T12:00:00.000Z',
  ...extra,
});

/** Answers the list with `rows`, and anything else with `others`. */
function answer(rows: unknown[], others: (method: string, path: string) => unknown = () => ({})) {
  api.mockImplementation(async (method: string, path: string) =>
    method === 'get' ? { invitations: rows } : others(method, path),
  );
}

function setup({ owner = true, status = online }: { owner?: boolean; status?: SyncStatus } = {}) {
  const listeners = new Set<() => void>();
  const engine = {
    getStatus: () => status,
    subscribeStatus: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const setStatus = (next: SyncStatus) => {
    status = next;
    act(() => {
      for (const listener of listeners) listener();
    });
  };
  const user = userEvent.setup();
  render(
    <StoreProvider store={sidebarStore()}>
      <SyncEngineProvider value={engine as never}>
        <PendingInvitations manages={owner} />
      </SyncEngineProvider>
    </StoreProvider>,
  );
  return { user, setStatus };
}

const list = () => screen.findByRole('list', { name: 'Pending invitations' });

describe('PendingInvitations', () => {
  afterEach(() => {
    cleanup();
    api.mockReset();
    vi.clearAllMocks();
  });

  it('shows nothing to a member, and does not ask', () => {
    setup({ owner: false });
    expect(screen.queryByRole('region')).toBeNull();
    expect(api).not.toHaveBeenCalled();
  });

  it('lists the pending invitations: the address, where it leads, when it expires', async () => {
    answer([
      pending('ana'),
      pending('ben', { teamId: TEAM }),
      pending('cal', { teamId: TEAM, projectId: WEB }),
      pending('link', { kind: 'link', email: null }),
    ]);
    setup();
    const rows = within(await list()).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('ana@example.test'),
      expect.stringContaining('ben@example.test'),
      expect.stringContaining('cal@example.test'),
      expect.stringContaining('Invitation link'),
    ]);
    expect(rows[0]?.textContent).toContain('Expires Dec 19, 2099');
    // The team's name, and for a project the project's.
    expect(rows[1]?.textContent).toContain('Web · Expires');
    expect(rows[2]?.textContent).toContain('Triage · Expires');
    expect(api).toHaveBeenCalledWith('get', '/api/invitations', expect.objectContaining({ query: {} }));
    expect(screen.getByRole('region', { name: 'Pending invitations' })).toBeDefined();
  });

  it('has no Resend on a link, which has no address to send to', async () => {
    answer([pending('link', { kind: 'link', email: null })]);
    setup();
    await list();
    expect(screen.queryByRole('button', { name: /Resend/ })).toBeNull();
  });

  it('leaves the section out when nothing is pending', async () => {
    answer([]);
    setup();
    await waitFor(() => expect(api).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('says it could not load, and tries again', async () => {
    api.mockRejectedValueOnce(new ApiRequestError('no', { code: 'internal_error', status: 500 }));
    const { user } = setup();
    expect(await screen.findByText(/Couldn’t load the pending invitations\./)).toBeDefined();
    answer([pending('ana')]);
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await list()).toBeDefined();
  });

  it('asks again when an invitation was made, resent or revoked elsewhere in the tab', async () => {
    answer([pending('ana')]);
    setup();
    await list();
    answer([pending('ana'), pending('ben')]);
    act(() => notifyInvitationsChanged());
    await waitFor(() => expect(within(screen.getByRole('list')).getAllByRole('listitem')).toHaveLength(2));
  });

  describe('Resend', () => {
    it('sends the invitation again for its own scope and says so', async () => {
      answer([pending('ben', { teamId: TEAM })], () => ({
        results: [{ email: 'ben@example.test', status: 'resent', invitation: pending('ben'), inOtherWorkspace: false }],
      }));
      const { user } = setup();
      await user.click(await screen.findByRole('button', { name: 'Resend the invitation to ben@example.test' }));
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Invitation resent to ben@example.test'));
      expect(api).toHaveBeenCalledWith('post', '/api/invitations', {
        body: { emails: ['ben@example.test'], teamId: TEAM },
      });
    });

    it('says when the person has already joined', async () => {
      answer([pending('ben')], () => ({
        results: [{ email: 'ben@example.test', status: 'already_in_scope', invitation: null, inOtherWorkspace: false }],
      }));
      const { user } = setup();
      await user.click(await screen.findByRole('button', { name: /Resend/ }));
      await waitFor(() => expect(toast).toHaveBeenCalledWith('ben@example.test has already joined.'));
    });

    it('says what went wrong when the API refuses', async () => {
      api.mockImplementation(async (method: string) => {
        if (method === 'get') return { invitations: [pending('ben')] };
        throw new ApiRequestError('slow', { code: 'rate_limited', status: 429, retryAfterSeconds: 30 });
      });
      const { user } = setup();
      await user.click(await screen.findByRole('button', { name: /Resend/ }));
      await waitFor(() =>
        expect(toast).toHaveBeenCalledWith('Too many invitations from this workspace. Try again in a minute.'),
      );
    });
  });

  describe('Revoke', () => {
    it('is in the "⋯" menu in the danger tone, revokes at once and refreshes the list', async () => {
      let revoked = false;
      api.mockImplementation(async (method: string) => {
        if (method === 'delete') {
          revoked = true;
          return pending('ben');
        }
        return { invitations: revoked ? [] : [pending('ben')] };
      });
      const { user } = setup();
      await user.click(await screen.findByRole('button', { name: 'More for ben@example.test' }));
      const revoke = await screen.findByRole('menuitem', { name: 'Revoke ben@example.test' });
      await user.click(revoke);
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Revoked ben@example.test'));
      expect(api).toHaveBeenCalledWith('delete', '/api/invitations/{invitationId}', { path: { invitationId: 'ben' } });
      await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
    });

    it('puts focus on the next invitation once the revoked one is gone, not on the body', async () => {
      let revoked = false;
      api.mockImplementation(async (method: string) => {
        if (method === 'delete') {
          revoked = true;
          return pending('ben');
        }
        return { invitations: revoked ? [pending('cal')] : [pending('ben'), pending('cal')] };
      });
      const { user } = setup();
      await user.click(await screen.findByRole('button', { name: 'More for ben@example.test' }));
      await user.click(await screen.findByRole('menuitem', { name: 'Revoke ben@example.test' }));
      await waitFor(() =>
        expect(document.activeElement).toBe(
          screen.getByRole('button', { name: 'Resend the invitation to cal@example.test' }),
        ),
      );
    });

    it('leaves focus on blank space when the person went there before someone else removed the row', async () => {
      answer([pending('ben'), pending('cal')]);
      const { user, setStatus } = setup();
      (await screen.findByRole('button', { name: 'More for ben@example.test' })).focus();
      await user.click(document.body);
      // Revoked by another owner: the list is asked for again, here after the connection came back.
      answer([pending('cal')]);
      setStatus(offline);
      setStatus(online);
      await waitFor(() => expect(screen.queryByText('ben@example.test')).toBeNull());
      await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
      expect(document.activeElement).toBe(document.body);
    });

    it('names a link as "the invitation link"', async () => {
      answer([pending('link', { kind: 'link', email: null })]);
      const { user } = setup();
      await user.click(await screen.findByRole('button', { name: 'More for Invitation link' }));
      await user.click(await screen.findByRole('menuitem', { name: 'Revoke Invitation link' }));
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Revoked the invitation link'));
    });

    it('says when it could not revoke, and keeps the row', async () => {
      api.mockImplementation(async (method: string) => {
        if (method === 'delete') throw new ApiRequestError('conflict', { code: 'conflict', status: 409 });
        return { invitations: [pending('ben')] };
      });
      const { user } = setup();
      await user.click(await screen.findByRole('button', { name: 'More for ben@example.test' }));
      await user.click(await screen.findByRole('menuitem', { name: /Revoke/ }));
      await waitFor(() => expect(toast).toHaveBeenCalledWith('Couldn’t revoke ben@example.test. Try again.'));
      expect(screen.getByText('ben@example.test')).toBeDefined();
    });
  });

  describe('without a connection', () => {
    it('does not ask, and says the list needs one', () => {
      setup({ status: offline });
      expect(screen.getByText('Pending invitations need a connection.')).toBeDefined();
      expect(api).not.toHaveBeenCalled();
    });

    it('keeps the list it had when the connection drops, with Resend and Revoke saying "Needs a connection"', async () => {
      answer([pending('ben')], () => ({}));
      const { user, setStatus } = setup();
      await list();
      setStatus(offline);
      expect(screen.getByText('ben@example.test')).toBeDefined();
      const resend = screen.getByRole('button', { name: /Resend/ });
      expect(resend.getAttribute('aria-disabled')).toBe('true');
      await user.click(resend);
      await user.click(screen.getByRole('button', { name: 'More for ben@example.test' }));
      const revoke = await screen.findByRole('menuitem', { name: /Revoke/ });
      expect(revoke.getAttribute('aria-disabled')).toBe('true');
      await user.click(revoke);
      expect(api).toHaveBeenCalledTimes(1);
      expect(toast).not.toHaveBeenCalled();
    });

    it('asks again when the connection is back', async () => {
      const { setStatus } = setup({ status: offline });
      expect(api).not.toHaveBeenCalled();
      answer([pending('ben')]);
      setStatus(online);
      expect(await list()).toBeDefined();
    });
  });
});
