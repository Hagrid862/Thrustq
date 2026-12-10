import { describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../api/client';
import { formatWait, parseEmail, requestSignIn, signInErrorMessage } from './sign-in-request';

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

describe('parseEmail', () => {
  it('returns the address as the API stores it', () => {
    expect(parseEmail('  Ana@Example.COM ')).toBe('ana@example.com');
  });

  it.each(['', '   ', 'ana', 'ana@', '@example.com', 'ana example.com'])('refuses %j', (value) => {
    expect(parseEmail(value)).toBeUndefined();
  });
});

describe('requestSignIn', () => {
  it('posts the normalised address and the page to return to through the typed client', async () => {
    const { api, send } = client(json({ status: 'email_sent' }));
    expect(await requestSignIn(' Ana@Example.com', '/acme/issue/WEB-42', api)).toEqual({
      kind: 'sent',
      email: 'ana@example.com',
    });
    const [url, init] = send.mock.calls[0] ?? [];
    expect(url).toBe('/api/auth/sign-in');
    expect(init).toMatchObject({ method: 'POST', credentials: 'same-origin' });
    expect(JSON.parse(String(init?.body))).toEqual({ email: 'ana@example.com', redirectPath: '/acme/issue/WEB-42' });
  });

  it('sends no redirect path for the start page', async () => {
    const { api, send } = client(json({ status: 'email_sent' }));
    await requestSignIn('ana@example.com', '/', api);
    expect(JSON.parse(String(send.mock.calls[0]?.[1]?.body))).toEqual({ email: 'ana@example.com' });
  });

  it('sends the token of the invitation link the person came from, and nothing for a person who did not', async () => {
    const token = `${'a'.repeat(40)}-_b`;
    const { api, send } = client(json({ status: 'email_sent' }));
    await requestSignIn('ana@example.com', '/invite', api, token);
    expect(JSON.parse(String(send.mock.calls[0]?.[1]?.body))).toEqual({
      email: 'ana@example.com',
      redirectPath: '/invite',
      invitationToken: token,
    });
    await requestSignIn('ana@example.com', '/invite', api);
    expect(JSON.parse(String(send.mock.calls[1]?.[1]?.body))).not.toHaveProperty('invitationToken');
  });

  it('reports invite-only with the address', async () => {
    const { api } = client(json({ status: 'invite_only' }));
    expect(await requestSignIn('ana@example.com', '/', api)).toEqual({ kind: 'invite-only', email: 'ana@example.com' });
  });

  it('checks the address before asking, and asks nothing when it is not one', async () => {
    const { api, send } = client(json({ status: 'email_sent' }));
    expect(await requestSignIn('  ', '/', api)).toEqual({ kind: 'invalid-email', empty: true });
    expect(await requestSignIn('ana@', '/', api)).toEqual({ kind: 'invalid-email', empty: false });
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ['the API refuses the address', apiError('validation_failed', 400), { kind: 'invalid-email', empty: false }],
    [
      'too many requests, with the wait',
      apiError('rate_limited', 429, { 'retry-after': '120' }),
      { kind: 'rate-limited', retryAfterSeconds: 120 },
    ],
    [
      'too many requests, no wait',
      apiError('rate_limited', 429),
      { kind: 'rate-limited', retryAfterSeconds: undefined },
    ],
    ['the email was not accepted', apiError('service_unavailable', 503), { kind: 'not-sent' }],
    ['a server error', apiError('internal_error', 500), { kind: 'failed' }],
    ['the Origin check', apiError('forbidden', 403), { kind: 'failed' }],
    ['a proxy page', new Response('<h1>Bad gateway</h1>', { status: 502 }), { kind: 'failed' }],
    ['no connection', new TypeError('Failed to fetch'), { kind: 'offline' }],
  ])('maps %s', async (_, answer, outcome) => {
    const { api } = client(answer);
    expect(await requestSignIn('ana@example.com', '/', api)).toEqual(outcome);
  });
});

describe('formatWait', () => {
  it.each([
    [1, '1 minute'],
    [60, '1 minute'],
    [61, '2 minutes'],
    [3540, '59 minutes'],
    [3600, '1 hour'],
    [3601, '2 hours'],
  ])('%i seconds is %s', (seconds, text) => {
    expect(formatWait(seconds)).toBe(text);
  });
});

describe('signInErrorMessage', () => {
  it('has a message for every failure and none for the answers that move on', () => {
    expect(signInErrorMessage({ kind: 'invalid-email', empty: true })).toBe('Enter your email address.');
    expect(signInErrorMessage({ kind: 'invalid-email', empty: false })).toMatch(/valid email address/);
    expect(signInErrorMessage({ kind: 'rate-limited', retryAfterSeconds: 300 })).toBe(
      'Too many sign-in requests. Try again in 5 minutes.',
    );
    expect(signInErrorMessage({ kind: 'rate-limited', retryAfterSeconds: undefined })).toMatch(/Wait a few minutes/);
    expect(signInErrorMessage({ kind: 'not-sent' })).toMatch(/couldn't be sent/);
    expect(signInErrorMessage({ kind: 'offline' })).toMatch(/Can't reach Thrustq/);
    expect(signInErrorMessage({ kind: 'failed' })).toBe('Something went wrong. Try again.');
    expect(signInErrorMessage({ kind: 'sent', email: 'a@b.co' })).toBeUndefined();
    expect(signInErrorMessage({ kind: 'invite-only', email: 'a@b.co' })).toBeUndefined();
  });
});
