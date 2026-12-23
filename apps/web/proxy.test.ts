// @vitest-environment node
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
