// @vitest-environment node
import { parsePullResponse, pushResponseSchema, SYNC_USER_HEADER } from '@thrustq/shared';
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { proxy } from './proxy';

const visit = (cookie: string | undefined, accept = 'text/html,application/xhtml+xml') =>
  proxy(
    new NextRequest('https://thrustq.test/acme/inbox', {
      headers: { accept, ...(cookie ? { cookie } : {}) },
    }),
  ).headers.get('set-cookie');

describe('the theme cookie', () => {
  it('is sent again by a page load, so it outlives what a script may keep', () => {
    expect(visit('thrustq-theme=light')).toMatch(
      /^thrustq-theme=light; Path=\/; .*Max-Age=31536000; Secure; SameSite=lax/i,
    );
  });

  it('is left alone without a choice, and by a client navigation', () => {
    expect(visit(undefined)).toBeNull();
    expect(visit('thrustq-theme=purple')).toBeNull();
    expect(visit('thrustq-theme=dark', '*/*')).toBeNull();
  });
});

describe('a sync request', () => {
  const send = (path: string, headers: Record<string, string> = {}) =>
    proxy(new NextRequest(`https://thrustq.test${path}`, { method: 'POST', headers }));
  const passedOn = (response: Response) => response.headers.get('x-middleware-next') === '1';

  it('of a tab older than this build is answered `upgrade_required`, and goes no further', async () => {
    for (const path of ['/api/sync/push', '/api/sync/pull']) {
      const response = send(path);
      expect(response.status).toBe(200);
      expect(passedOn(response)).toBe(false);
      const body: unknown = await response.json();
      // As the old build parses each of the two answers.
      const parsed = path.endsWith('pull') ? parsePullResponse(body) : pushResponseSchema.parse(body);
      expect(parsed).toEqual({ type: 'upgrade_required', min_protocol_version: 2 });
    }
  });

  it('that names its person goes to the API, untouched', () => {
    const response = send('/api/sync/pull', { [SYNC_USER_HEADER]: '00000000-0000-7000-8000-000000000001' });
    expect(passedOn(response)).toBe(true);
    expect(response.headers.get('content-security-policy')).toBeNull();
  });
});
