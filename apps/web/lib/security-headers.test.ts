import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import config from '../next.config';
import { proxy, config as proxyConfig } from '../proxy';
import { contentSecurityPolicy, HSTS, makeNonce, staticSecurityHeaders } from './security-headers';

const directive = (policy: string, name: string) =>
  policy
    .split('; ')
    .find((part) => part === name || part.startsWith(`${name} `))
    ?.slice(name.length)
    .trim()
    .split(' ');

describe('contentSecurityPolicy', () => {
  const policy = contentSecurityPolicy('abc123', { development: false });

  it('runs script only with the nonce, and never allows inline script or eval in production', () => {
    expect(directive(policy, 'script-src')).toEqual(["'self'", "'nonce-abc123'", "'strict-dynamic'"]);
    expect(policy).not.toContain('unsafe-eval');
    expect(directive(policy, 'script-src')).not.toContain("'unsafe-inline'");
  });

  it('allows eval only in development, for React debugging', () => {
    expect(directive(contentSecurityPolicy('n', { development: true }), 'script-src')).toContain("'unsafe-eval'");
  });

  it('allows inline `<style>` only in development, for hot reloading', () => {
    expect(directive(contentSecurityPolicy('n', { development: true }), 'style-src')).toEqual([
      "'self'",
      "'unsafe-inline'",
    ]);
    expect(policy).not.toMatch(/style-src [^;]*unsafe-inline/);
  });

  it('allows `<style>` and `<link>` styles only from this origin or with the nonce', () => {
    expect(directive(policy, 'style-src')).toEqual(["'self'", "'nonce-abc123'"]);
  });

  it('has exactly one inline exception: style attributes (the sidebar width the server renders)', () => {
    const inline = policy.split('; ').filter((part) => part.includes("'unsafe-inline'"));
    expect(inline).toEqual(["style-src-attr 'unsafe-inline'"]);
  });

  it('keeps everything else on this origin, and frames, plugins and a changed base URL out', () => {
    expect(directive(policy, 'default-src')).toEqual(["'self'"]);
    expect(directive(policy, 'connect-src')).toEqual(["'self'"]);
    expect(directive(policy, 'worker-src')).toEqual(["'self'"]);
    expect(directive(policy, 'font-src')).toEqual(["'self'"]);
    // `blob:` is the preview of a picked avatar or logo (Lurt's `PictureField` makes that address).
    expect(directive(policy, 'img-src')).toEqual(["'self'", 'data:', 'blob:']);
    expect(directive(policy, 'object-src')).toEqual(["'none'"]);
    expect(directive(policy, 'base-uri')).toEqual(["'self'"]);
    expect(directive(policy, 'form-action')).toEqual(["'self'", 'https://github.com']);
    expect(directive(policy, 'frame-ancestors')).toEqual(["'none'"]);
    // GitHub is the one other origin, and only to post a form to.
    expect(policy.replace("form-action 'self' https://github.com", '')).not.toMatch(/\*|https?:/);
  });
});

describe('makeNonce', () => {
  it('is 128 random bits in base64, different every time', () => {
    const a = makeNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(makeNonce()).not.toBe(a);
  });
});

describe('proxy', () => {
  const request = (path = '/sign-in') => new NextRequest(`http://localhost:3000${path}`);

  it('sets a policy with a fresh nonce on the response, and passes the same one to the render', () => {
    const first = proxy(request());
    const second = proxy(request());
    const policy = first.headers.get('content-security-policy') ?? '';
    const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
    expect(nonce).toBeTruthy();
    expect(second.headers.get('content-security-policy')).not.toContain(`'nonce-${nonce}'`);
    // The request headers the render sees carry the policy: Next.js takes the nonce for its own scripts from there.
    expect(first.headers.get('x-middleware-request-content-security-policy')).toBe(policy);
    expect(first.headers.get('x-middleware-override-headers')).toContain('content-security-policy');
  });

  it('runs on pages, not on built files or prefetches, and of the API only on sync', () => {
    const { source, missing } = proxyConfig.matcher[0] as { source: string; missing: { key: string }[] };
    const matches = (path: string) => new RegExp(`^${source}$`).test(path);
    expect(matches('/acme/project/ACM')).toBe(true);
    expect(matches('/sign-in/confirm')).toBe(true);
    // A workspace whose address only starts with "api" is a page too.
    expect(matches('/apiary/my-issues')).toBe(true);
    expect(matches('/api-labs/x')).toBe(true);
    expect(matches('/api/health')).toBe(false);
    // The worker's script is not a page (#457).
    expect(matches('/sw.js')).toBe(false);
    expect(matches('/acme/sw.js')).toBe(true);
    expect(matches('/_next/static/chunks/a.js')).toBe(false);
    expect(missing.map((header) => header.key)).toEqual(['next-router-prefetch', 'purpose']);
    expect(proxyConfig.matcher.slice(1)).toEqual(['/api/sync/:path*']);
  });
});

describe('static headers', () => {
  const headers = (hsts: boolean) => Object.fromEntries(staticSecurityHeaders({ hsts }).map((h) => [h.key, h.value]));

  it('stop sniffing, framing and referrer leaks', () => {
    expect(headers(false)).toMatchObject({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Cross-Origin-Opener-Policy': 'same-origin',
    });
    expect(headers(false)['Permissions-Policy']).toContain('camera=()');
  });

  it('add Strict-Transport-Security only when asked', () => {
    expect(headers(false)['Strict-Transport-Security']).toBeUndefined();
    expect(headers(true)['Strict-Transport-Security']).toBe(HSTS);
  });

  it('are set on every path by next.config, which hides the framework header', async () => {
    const rules = (await config.headers?.()) ?? [];
    expect(rules).toHaveLength(1);
    expect(rules[0]?.source).toBe('/:path*');
    expect(rules[0]?.headers.map((h) => h.key)).toContain('X-Content-Type-Options');
    expect(config.poweredByHeader).toBe(false);
  });
});
