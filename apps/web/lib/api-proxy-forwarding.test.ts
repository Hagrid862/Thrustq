import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

// The API counts rate limits per client IP from a header the proxy in front of us wrote (apps/api/src/common/client-ip.ts):
// `X-Real-IP` on Railway, or the last entries of `X-Forwarded-For` behind a proxy that appends. That holds only while
// `web`'s forward of `/api/*` (`rewrites` in next.config.ts) changes neither: if Next's proxy turned on `xfwd`, it would
// write the address of Railway's edge over them or after them, and every person would share one limit.
// Found by reading the code of next 16.5.0 (#142); this fails when an upgrade changes it, so the value is looked at again.

describe('the forward of /api/* to the API', () => {
  const source = readFileSync(
    createRequire(import.meta.url).resolve('next/dist/server/lib/router-utils/proxy-request.js'),
    'utf8',
  );

  it('does not ask the proxy to write X-Forwarded-* headers', () => {
    expect(source).toContain("require('next/dist/compiled/httpxy')");
    expect(source).not.toMatch(/xfwd/i);
    expect(source).not.toMatch(/x-forwarded-for/i);
    expect(source).not.toMatch(/x-real-ip/i);
  });

  it('only sets X-Forwarded-Host, and passes the rest of the request headers on', () => {
    expect([...source.matchAll(/'(x-forwarded-[a-z]+)'/g)].map((match) => match[1])).toEqual(['x-forwarded-host']);
  });
});
