// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../api/client';
import { identityHints, signInMark, writeIdentityHint } from '../sync/identity-hint';
import {
  confirmWithCode,
  confirmWithToken,
  describeLink,
  parseCode,
  signInConfirmMessage,
  tokenFromHash,
} from './sign-in-confirm';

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

describe('parseCode', () => {
  it.each([
    ['123456', '123456'],
    [' 123 456 ', '123456'],
    ['1 2 3 4 5 6', '123456'],
  ])('reads %j as %j', (value, code) => {
    expect(parseCode(value)).toBe(code);
  });

  it.each(['', '12345', '1234567', '12345a', '123-456'])('refuses %j', (value) => {
    expect(parseCode(value)).toBeUndefined();
  });
});

describe('tokenFromHash', () => {
  it('reads the token of the link', () => {
    expect(tokenFromHash(`#token=${token}`)).toBe(token);
  });

  it.each(['', '#', '#token=', '#token=short', `#other=${token}`])('finds none in %j', (hash) => {
    expect(tokenFromHash(hash)).toBeUndefined();
  });
});

describe('confirmWithCode', () => {
  it('posts the address and the code without spaces through the typed client', async () => {
    const { api, send } = client(json({ status: 'signed_in', redirectPath: '/acme/issue/WEB-42' }));
    expect(await confirmWithCode('ana@example.com', '123 456', api)).toEqual({
      kind: 'signed-in',
      to: '/acme/issue/WEB-42',
    });
    const [url, init] = send.mock.calls[0] ?? [];
    expect(url).toBe('/api/auth/sign-in/confirm');
    expect(init).toMatchObject({ method: 'POST', credentials: 'same-origin' });
    expect(JSON.parse(String(init?.body))).toEqual({ email: 'ana@example.com', code: '123456' });
  });

  it('goes to the start page without a redirect path', async () => {
    const { api } = client(json({ status: 'signed_in', redirectPath: null }));
    expect(await confirmWithCode('ana@example.com', '123456', api)).toEqual({ kind: 'signed-in', to: '/' });
  });

  it('checks the redirect path with safeReturnTo, whatever the API says', async () => {
    const { api } = client(json({ status: 'signed_in', redirectPath: '//evil.example' }));
    expect(await confirmWithCode('ana@example.com', '123456', api)).toEqual({ kind: 'signed-in', to: '/' });
  });

  it('sends nothing for a code that isn’t 6 digits', async () => {
    const { api, send } = client(json({ status: 'wrong_code' }));
    expect(await confirmWithCode('ana@example.com', '  ', api)).toEqual({ kind: 'invalid-code', empty: true });
    expect(await confirmWithCode('ana@example.com', '12345', api)).toEqual({ kind: 'invalid-code', empty: false });
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    [json({ status: 'wrong_code' }), { kind: 'wrong-code' }],
    [json({ status: 'expired' }), { kind: 'expired' }],
    [json({ status: 'invite_only' }), { kind: 'invite-only' }],
    [apiError('validation_failed', 400), { kind: 'invalid-code', empty: false }],
    [apiError('rate_limited', 429, { 'retry-after': '90' }), { kind: 'rate-limited', retryAfterSeconds: 90 }],
    [apiError('internal_error', 500), { kind: 'failed' }],
    [new TypeError('Failed to fetch'), { kind: 'offline' }],
  ])('maps %o', async (answer, outcome) => {
    const { api } = client(answer);
    expect(await confirmWithCode('ana@example.com', '123456', api)).toEqual(outcome);
  });
});

describe('confirmWithToken', () => {
  it('posts only the token', async () => {
    const { api, send } = client(json({ status: 'signed_in', redirectPath: null }));
    expect(await confirmWithToken(token, false, api)).toEqual({ kind: 'signed-in', to: '/' });
    expect(JSON.parse(String(send.mock.calls[0]?.[1]?.body))).toEqual({ token });
  });

  it.each([
    ['forgets who was remembered once signed in', { status: 'signed_in', redirectPath: null }, 0],
    ['keeps who was remembered when nobody is signed in', { status: 'expired' }, 1],
  ])('%s, so only a confirmed person’s copy opens', async (_, answer, left) => {
    writeIdentityHint('acme', { userId: 'ana', workspaceId: 'w1' });
    const { api } = client(json(answer));
    const mark = signInMark();
    await confirmWithToken(token, false, api);
    expect(identityHints()).toHaveLength(left);
    // A new mark tells every tab that what it asked before may name someone else.
    expect(signInMark() !== mark).toBe(left === 0);
    localStorage.clear();
  });

  it('reads a 400 as a broken link', async () => {
    const { api } = client(apiError('validation_failed', 400));
    expect(await confirmWithToken(token, false, api)).toEqual({ kind: 'invalid-link' });
  });

  it('says it switches accounts only when the person chose to', async () => {
    const { api, send } = client(json({ status: 'signed_in', redirectPath: null }));
    await confirmWithToken(token, true, api);
    expect(JSON.parse(String(send.mock.calls[0]?.[1]?.body))).toEqual({ token, switchAccount: true });
  });

  it('keeps who was remembered when another account is signed in', async () => {
    writeIdentityHint('acme', { userId: 'ana', workspaceId: 'w1' });
    const answer = { status: 'other_account', email: 'bo@example.test', signedInAs: 'ana@example.test' };
    const { api } = client(json(answer));
    expect(await confirmWithToken(token, false, api)).toEqual({
      kind: 'other-account',
      email: 'bo@example.test',
      signedInAs: 'ana@example.test',
    });
    expect(identityHints()).toHaveLength(1);
    localStorage.clear();
  });
});

describe('describeLink', () => {
  it('names whose the link is', async () => {
    const answer = { status: 'valid', email: 'bo@example.test', signedInAs: null };
    const { api, send } = client(json(answer));
    expect(await describeLink(token, api)).toEqual({ kind: 'valid', email: 'bo@example.test', signedInAs: null });
    expect(send.mock.calls[0]?.[0]).toBe('/api/auth/sign-in/link');
    expect(JSON.parse(String(send.mock.calls[0]?.[1]?.body))).toEqual({ token });
  });

  it.each([
    [json({ status: 'expired' }), { kind: 'expired' }],
    [apiError('validation_failed', 400), { kind: 'invalid-link' }],
    [new TypeError('offline'), { kind: 'unknown', message: expect.stringContaining("Can't reach Thrustq") }],
    [apiError('rate_limited', 429), { kind: 'unknown', message: expect.stringContaining('Too many tries') }],
    [apiError('internal', 500), { kind: 'unknown', message: 'Something went wrong. Try again.' }],
  ])('reads the other answers (%#)', async (answer, outcome) => {
    const { api } = client(answer);
    expect(await describeLink(token, api)).toEqual(outcome);
  });
});

describe('signInConfirmMessage', () => {
  it('uses the glossary copy for the code errors', () => {
    expect(signInConfirmMessage({ kind: 'wrong-code' })).toBe(
      "That code doesn't match. Check the email or send a new one.",
    );
    expect(signInConfirmMessage({ kind: 'expired' })).toBe('This code has expired, send a new one.');
  });

  it('names the wait of a rate limit', () => {
    expect(signInConfirmMessage({ kind: 'rate-limited', retryAfterSeconds: 61 })).toBe(
      'Too many tries. Try again in 2 minutes.',
    );
    expect(signInConfirmMessage({ kind: 'rate-limited', retryAfterSeconds: undefined })).toMatch(/few minutes/);
  });

  it('has no message for the outcomes that leave the step', () => {
    expect(signInConfirmMessage({ kind: 'signed-in', to: '/' })).toBeUndefined();
    expect(signInConfirmMessage({ kind: 'invite-only' })).toBeUndefined();
  });
});
