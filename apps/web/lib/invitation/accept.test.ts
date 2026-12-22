// @vitest-environment jsdom
import type { InvitationDetails } from '@thrustq/shared';
import { describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../api/client';
import { acceptInvitation, landingPath, lookupInvitation, whoIsLooking } from './accept';

const json = (body: unknown, status = 200, headers?: Record<string, string>) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const apiError = (code: string, status: number, headers?: Record<string, string>) =>
  json({ code, message: 'm', requestId: 'r' }, status, headers);

function client(answer: Response | Error) {
  const send = vi.fn<typeof fetch>(async () => {
    if (answer instanceof Error) throw answer;
    return answer;
  });
  return { api: createApiClient({ fetch: send, onUnauthorized: vi.fn() }), send };
}

const token = `${'a'.repeat(40)}-_b`;
const id = '0198f3a0-0000-7000-8000-000000000001';

const invitation: InvitationDetails = {
  kind: 'email',
  workspace: { id, name: 'Acme', slug: 'acme' },
  role: 'member',
  team: null,
  project: null,
  invitedBy: { name: 'Ana Kowalska', email: 'ana@example.com' },
  emailHint: 'b***@example.com',
  expiresAt: '2026-12-17T10:00:00.000Z',
};

describe('lookupInvitation', () => {
  it('posts the token in the body, never in the address', async () => {
    const { api, send } = client(json({ status: 'pending', invitation }));
    expect(await lookupInvitation(token, api)).toEqual({ kind: 'pending', invitation });
    const [url, init] = send.mock.calls[0] ?? [];
    expect(url).toBe('/api/invitations/lookup');
    expect(JSON.parse(String(init?.body))).toEqual({ token });
  });

  it.each([
    ['wrong_account', 'wrong-account'],
    ['blocked', 'blocked'],
  ])('reads %s with its details', async (status, kind) => {
    const { api } = client(json({ status, invitation }));
    expect(await lookupInvitation(token, api)).toEqual({ kind, invitation });
  });

  it.each(['expired', 'revoked', 'used'] as const)('reads %s, which comes alone', async (status) => {
    const { api } = client(json({ status }));
    expect(await lookupInvitation(token, api)).toEqual({ kind: status });
  });

  it.each([
    [apiError('not_found', 404), { kind: 'unknown-link' }],
    [apiError('validation_failed', 400), { kind: 'unknown-link' }],
    [apiError('rate_limited', 429, { 'retry-after': '90' }), { kind: 'rate-limited', retryAfterSeconds: 90 }],
    [apiError('internal_error', 500), { kind: 'failed' }],
    [new TypeError('Failed to fetch'), { kind: 'offline' }],
  ])('turns a failure into a state, never a throw (%#)', async (answer, outcome) => {
    const { api } = client(answer);
    expect(await lookupInvitation(token, api)).toEqual(outcome);
  });
});

describe('acceptInvitation', () => {
  it('accepts and names where the person joined', async () => {
    const { api } = client(
      json({ status: 'accepted', workspace: { id, name: 'Acme', slug: 'acme' }, teamId: id, projectId: null }),
    );
    expect(await acceptInvitation(token, api)).toEqual({ kind: 'accepted', workspaceSlug: 'acme', teamId: id });
  });

  it.each([
    ['wrong_account', 'wrong-account'],
    ['blocked', 'blocked'],
    ['expired', 'expired'],
    ['revoked', 'revoked'],
    ['used', 'used'],
  ])('reads %s as its own outcome', async (status, kind) => {
    const { api } = client(json({ status }));
    expect(await acceptInvitation(token, api)).toEqual({ kind });
  });

  it('says signed-out for a 401 instead of throwing', async () => {
    const { api } = client(apiError('unauthorized', 401));
    expect(await acceptInvitation(token, api)).toEqual({ kind: 'signed-out' });
  });

  it('turns the other failures into states', async () => {
    expect(await acceptInvitation(token, client(apiError('not_found', 404)).api)).toEqual({ kind: 'unknown-link' });
    expect(await acceptInvitation(token, client(new TypeError('x')).api)).toEqual({ kind: 'offline' });
  });
});

describe('whoIsLooking and the copies on this device', () => {
  const kept = () => Object.keys(localStorage).filter((key) => key.startsWith('thrustq:workspace:'));
  const remember = () =>
    localStorage.setItem('thrustq:workspace:acme', JSON.stringify({ userId: 'someone-else', workspaceId: id }));
  const me = { user: { id, email: 'ana@example.com', name: null }, workspace: null };

  it('forgets who was here when someone is signed in', async () => {
    remember();
    await whoIsLooking(client(json(me)).api);
    expect(kept()).toEqual([]);
  });

  it('keeps them without an answer', async () => {
    remember();
    await whoIsLooking(client(new TypeError('offline')).api);
    expect(kept()).toHaveLength(1);
    localStorage.clear();
  });
});

describe('whoIsLooking', () => {
  const me = { user: { id, email: 'ana@example.com', name: null }, workspace: null };

  it('knows a signed-in person with and without a workspace', async () => {
    expect(await whoIsLooking(client(json(me)).api)).toEqual({
      signedIn: true,
      email: 'ana@example.com',
      workspace: null,
    });
    const inWorkspace = { ...me, workspace: { id, name: 'Acme', slug: 'acme', role: 'member' } };
    expect(await whoIsLooking(client(json(inWorkspace)).api)).toEqual({
      signedIn: true,
      email: 'ana@example.com',
      workspace: { name: 'Acme', slug: 'acme' },
    });
  });

  it('knows a signed-out person from a 401, and says nothing when there is no answer', async () => {
    expect(await whoIsLooking(client(apiError('unauthorized', 401)).api)).toEqual({ signedIn: false });
    expect(await whoIsLooking(client(new TypeError('offline')).api)).toBeUndefined();
    expect(await whoIsLooking(client(apiError('internal_error', 500)).api)).toBeUndefined();
  });
});

describe('landingPath', () => {
  const joined = { workspaceSlug: 'acme', teamId: null };

  it('opens the invited project, the team page for a team, My issues for the workspace alone', () => {
    const project = { id, name: 'Web', prefix: 'WEB' };
    expect(landingPath({ ...invitation, team: { id, name: 'Web' }, project }, { ...joined, teamId: id })).toBe(
      '/acme/project/WEB',
    );
    expect(landingPath({ ...invitation, team: { id, name: 'Web' } }, { ...joined, teamId: id })).toBe(
      `/acme/team/${id}`,
    );
    expect(landingPath(invitation, joined)).toBe('/acme/my-issues');
  });
});
