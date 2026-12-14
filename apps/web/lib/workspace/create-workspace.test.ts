import { describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../api/client';
import { createWorkspace, createWorkspaceMessage, namePreview } from './create-workspace';

const created = {
  workspace: { id: '0193f100-0000-7000-8000-000000000001', name: 'Acme', slug: 'acme', role: 'owner' },
  team: { id: '0193f100-0000-7000-8000-000000000002', name: 'Acme' },
  triageProject: { id: '0193f100-0000-7000-8000-000000000003', name: 'Triage', prefix: 'ACM' },
};

function client(answer: () => Response | Promise<Response>) {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => answer());
  return { fetch, send: createApiClient({ fetch, onUnauthorized: () => {} }) };
}

const refusal = (status: number, code: string, headers?: Record<string, string>) => () =>
  Response.json({ code, message: 'm', requestId: 'r' }, { status, headers });

describe('createWorkspace', () => {
  it('sends only the trimmed name and leads to the first run of the Triage project', async () => {
    const { fetch, send } = client(() => Response.json(created, { status: 201 }));
    expect(await createWorkspace('  Acme  ', send)).toEqual({ kind: 'created', to: '/acme/project/ACM?first-run' });
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe('/api/workspaces');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ name: 'Acme' });
  });

  it.each([
    ['   ', 'empty', 'Enter a name for your workspace.'],
    ['a'.repeat(81), 'too-long', 'Use 80 characters or fewer.'],
    ['a\u0000b', 'unusable', "This name can't be used. Enter a different one."],
  ])('refuses %j without a request', async (name, reason, message) => {
    const { fetch, send } = client(() => Response.json(created, { status: 201 }));
    const outcome = await createWorkspace(name, send);
    expect(outcome).toEqual({ kind: 'invalid-name', reason });
    expect(createWorkspaceMessage(outcome)).toBe(message);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('counts the length in code points, as the API does', async () => {
    const { send } = client(() => Response.json(created, { status: 201 }));
    expect((await createWorkspace('🚀'.repeat(80), send)).kind).toBe('created');
  });

  it.each([
    [400, 'validation_failed', { kind: 'invalid-name', reason: 'unusable' }],
    [409, 'conflict', { kind: 'in-workspace' }],
    [403, 'forbidden', { kind: 'invite-only' }],
    [429, 'rate_limited', { kind: 'rate-limited', retryAfterSeconds: undefined }],
    [500, 'internal_error', { kind: 'failed' }],
  ])('maps %i %s', async (status, code, outcome) => {
    const { send } = client(refusal(status, code));
    expect(await createWorkspace('Acme', send)).toEqual(outcome);
  });

  it('keeps the wait of a 429', async () => {
    const { send } = client(refusal(429, 'rate_limited', { 'retry-after': '90' }));
    const outcome = await createWorkspace('Acme', send);
    expect(createWorkspaceMessage(outcome)).toBe('Too many tries. Try again in 2 minutes.');
  });

  it('says it is offline when there is no answer, and never throws', async () => {
    const { send } = client(() => Promise.reject(new TypeError('Failed to fetch')));
    expect(await createWorkspace('Acme', send)).toEqual({ kind: 'offline' });
    const broken = vi.fn(async () => {
      throw new Error('bug');
    });
    expect(await createWorkspace('Acme', broken as never)).toEqual({ kind: 'failed' });
  });
});

describe('namePreview', () => {
  it('shows what the API derives from the name', () => {
    expect(namePreview(' Acme Inc ')).toEqual({ slug: 'acme-inc', prefix: 'ACM' });
  });

  it('shows the fallbacks for a name without Latin letters', () => {
    expect(namePreview('東京')).toEqual({ slug: 'workspace', prefix: 'TRI' });
  });

  it('shows nothing without a name', () => {
    expect(namePreview('  ')).toBeUndefined();
  });
});
