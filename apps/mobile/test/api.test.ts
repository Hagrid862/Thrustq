import { ApiError, apiRequest } from '../src/api/client';
import type { Session } from '../src/auth/session-storage';
import { confirmCode, finishSignIn, revokeSessionToken, signInWithToken } from '../src/auth/sign-in';

interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  credentials: string;
  body: unknown;
}

const calls: Call[] = [];

/** Answers each request from `routes`, keyed by `METHOD path`. */
function serve(routes: Record<string, { status?: number; body?: unknown; raw?: string }>) {
  globalThis.fetch = jest.fn(async (url: string, init: RequestInit) => {
    const path = url.replace('https://t.example/api', '').split('?')[0];
    calls.push({
      method: init.method ?? 'GET',
      url,
      headers: init.headers as Record<string, string>,
      credentials: init.credentials ?? '',
      body: init.body ? JSON.parse(init.body as string) : undefined,
    });
    const route = routes[`${init.method} ${path}`] ?? {
      status: 404,
      body: { code: 'not_found', message: 'Not found' },
    };
    const status = route.status ?? 200;
    return {
      status,
      ok: status < 300,
      text: async () => route.raw ?? JSON.stringify(route.body ?? {}),
    } as Response;
  }) as typeof fetch;
}

const user = { id: 'u1', email: 'ada@example.test', name: 'Ada' };
const workspace = { id: 'w1', name: 'Acme', slug: 'acme', role: 'owner' as const, logoId: null };
const me = { user, workspace, workspaces: [workspace], canCreateWorkspace: false };
const session: Session = {
  baseUrl: 'https://t.example',
  token: 'tq_pat_secret',
  ownsToken: true,
  scope: 'read_write',
  workspace: { id: 'w1', name: 'Acme' },
  user,
};
const sent = () => calls.map((call) => `${call.method} ${call.url.replace('https://t.example/api', '')}`);

beforeEach(() => {
  calls.length = 0;
});

describe('apiRequest', () => {
  it('sends the token and no cookie', async () => {
    serve({ 'GET /auth/me': { body: me } });
    await apiRequest('https://t.example', '/auth/me', { token: 'tq_pat_x' });
    expect(calls[0]?.headers.Authorization).toBe('Bearer tq_pat_x');
    expect(calls[0]?.credentials).toBe('omit');
  });

  it('throws the server’s code and the first field problem', async () => {
    serve({
      'PATCH /issues/1': {
        status: 400,
        body: { code: 'validation_failed', message: 'Invalid', issues: [{ path: ['title'], message: 'Too small' }] },
      },
    });
    await expect(apiRequest('https://t.example', '/issues/1', { method: 'PATCH', body: {} })).rejects.toMatchObject({
      status: 400,
      code: 'validation_failed',
      message: 'Too small',
    });
  });

  it('says when the address is not Thrustq, and when nothing answers', async () => {
    serve({ 'GET /health': { raw: '<html>Sign in</html>' } });
    await expect(apiRequest('https://t.example', '/health')).rejects.toMatchObject({ code: 'not_thrustq' });
    globalThis.fetch = jest.fn(async () => {
      throw new TypeError('offline');
    }) as typeof fetch;
    const failure = apiRequest('https://t.example', '/health');
    await expect(failure).rejects.toBeInstanceOf(ApiError);
    await expect(failure).rejects.toMatchObject({ status: 0, code: 'network' });
  });
});

describe('sign-in', () => {
  it('signs the browser session out when the person has no workspace', async () => {
    serve({
      'POST /auth/sign-in/confirm': { body: { status: 'signed_in', redirectPath: null } },
      'GET /auth/me': { body: { ...me, workspace: null, workspaces: [] } },
      'POST /auth/sign-out': { body: { status: 'signed_out' } },
    });
    expect(await confirmCode('https://t.example', user.email, '123456')).toEqual({ status: 'no_workspace' });
    expect(sent()).toEqual(['POST /auth/sign-in/confirm', 'GET /auth/me', 'POST /auth/sign-out']);
    expect(calls.every((call) => call.credentials === 'include')).toBe(true);
  });

  it('passes a wrong code on without asking anything else', async () => {
    serve({ 'POST /auth/sign-in/confirm': { body: { status: 'wrong_code' } } });
    expect(await confirmCode('https://t.example', user.email, '000000')).toEqual({ status: 'wrong_code' });
    expect(calls).toHaveLength(1);
  });

  it('makes a token for the chosen workspace and ends the session', async () => {
    serve({
      'POST /tokens': { status: 201, body: { token: { scope: 'read_write' }, secret: 'tq_pat_new' } },
      'POST /auth/sign-out': { body: { status: 'signed_out' } },
    });
    const made = await finishSignIn('https://t.example', me, workspace, 'Thrustq app (iPhone)');
    expect(made).toEqual({ ...session, token: 'tq_pat_new' });
    expect(sent()).toEqual(['POST /tokens?workspace_id=w1', 'POST /auth/sign-out']);
    expect(calls[0]?.body).toEqual({ name: 'Thrustq app (iPhone)', scope: 'read_write', expiresInDays: 365 });
  });

  it('ends the session also when the token is refused', async () => {
    serve({
      'POST /tokens': { status: 409, body: { code: 'conflict', message: 'Too many active tokens' } },
      'POST /auth/sign-out': { body: { status: 'signed_out' } },
    });
    await expect(finishSignIn('https://t.example', me, workspace, 'x')).rejects.toMatchObject({ status: 409 });
    expect(sent()).toEqual(['POST /tokens?workspace_id=w1', 'POST /auth/sign-out']);
  });

  it('takes a pasted token with its own scope, and does not own it', async () => {
    serve({
      'GET /health': { body: { status: 'ok' } },
      'GET /auth/me': { body: me },
      'GET /tokens/self': { body: { scope: 'read' } },
    });
    const made = await signInWithToken('https://t.example', ' tq_pat_secret ');
    expect(made).toMatchObject({ token: 'tq_pat_secret', ownsToken: false, scope: 'read' });
  });

  it('revokes only a token the app made', async () => {
    serve({ 'DELETE /tokens/self': { body: {} } });
    expect(await revokeSessionToken({ ...session, ownsToken: false })).toBe(true);
    expect(calls).toHaveLength(0);
    expect(await revokeSessionToken(session)).toBe(true);
    expect(sent()).toEqual(['DELETE /tokens/self']);
  });

  it('reports a token that could not be revoked, and not one that is gone already', async () => {
    serve({ 'DELETE /tokens/self': { status: 401, body: { code: 'unauthorized', message: 'Sign in' } } });
    expect(await revokeSessionToken(session)).toBe(true);
    // An older instance has no such route.
    serve({ 'DELETE /tokens/self': { status: 403, body: { code: 'forbidden', message: 'No' } } });
    expect(await revokeSessionToken(session)).toBe(false);
  });
});
