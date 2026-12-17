import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../api/error';
import { unsubscribe, unsubscribeMessage, unsubscribeScopeOfToken, unsubscribeTokenFromHash } from './unsubscribe';

const mac = 'A'.repeat(43);
const token = (type: string) => `v1.${randomUUID()}.all.${type}.${mac}`;

describe('unsubscribeTokenFromHash', () => {
  it('reads a token from the fragment', () => {
    const value = token('assigned');
    expect(unsubscribeTokenFromHash(`#token=${value}`)).toBe(value);
  });

  it.each(['', '#', '#token=', '#token=abc', `#other=${token('all')}`, `#token=${token('all')}x.y`])(
    'finds none in %j',
    (hash) => {
      expect(unsubscribeTokenFromHash(hash)).toBeUndefined();
    },
  );
});

describe('unsubscribeScopeOfToken', () => {
  it('says which type, or all, for the words on the page', () => {
    expect(unsubscribeScopeOfToken(token('mentioned'))).toBe('mentioned');
    expect(unsubscribeScopeOfToken(token('all'))).toBe('all');
  });
});

describe('unsubscribe', () => {
  const failing = (code: string, retryAfterSeconds?: number) =>
    vi
      .fn()
      .mockRejectedValue(
        new ApiRequestError('m', { code: code as never, status: 400, requestId: 'r', retryAfterSeconds }),
      );

  it('posts the token in the body', async () => {
    const send = vi.fn().mockResolvedValue({ status: 'unsubscribed' });
    const value = token('assigned');
    expect(await unsubscribe(value, send)).toEqual({ kind: 'done' });
    expect(send).toHaveBeenCalledExactlyOnceWith('post', '/api/notifications/unsubscribe', {
      query: {},
      body: { token: value },
    });
  });

  it.each([
    ['not_found', 'unknown-link'],
    ['validation_failed', 'unknown-link'],
    ['bad_request', 'unknown-link'],
    ['network_error', 'offline'],
    ['internal_error', 'failed'],
  ])('says %s is %s', async (code, kind) => {
    expect((await unsubscribe(token('all'), failing(code))).kind).toBe(kind);
  });

  it('says how long to wait when rate limited', async () => {
    const outcome = await unsubscribe(token('all'), failing('rate_limited', 120));
    expect(outcome).toEqual({ kind: 'rate-limited', retryAfterSeconds: 120 });
    expect(unsubscribeMessage(outcome)).toMatch(/^Too many tries\. Try again in /);
  });

  it('never throws, whatever goes wrong', async () => {
    expect(await unsubscribe(token('all'), vi.fn().mockRejectedValue(new Error('boom')))).toEqual({ kind: 'failed' });
  });
});
