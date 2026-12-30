import path from 'node:path';
import type { NextConfig } from 'next';
import { movedPages } from './lib/moved-pages';
import { staticSecurityHeaders } from './lib/security-headers';

// One public origin (ADR 0003): the web app forwards /api/* to the API. No logic here.
// Next reads rewrites at build time, so API_URL must be set when building.
const apiUrl = process.env.API_URL ?? 'http://127.0.0.1:3001';

const config: NextConfig = {
  output: 'standalone',
  // The header says which framework answers, which helps nobody but someone looking for its known flaws.
  poweredByHeader: false,
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  // Because of `proxy.ts`, Next keeps a copy of every request body, `/api/*` included, and passes on no more than this.
  // It cuts the rest off without an error, so it must be above the largest upload the API takes
  // (`ATTACHMENT_MAX_BYTES`): the API then sees the excess and refuses it.
  experimental: { proxyClientMaxBodySize: '11mb' },
  // The Content Security Policy needs a nonce per request, so `proxy.ts` sets it; these never change.
  async headers() {
    return [{ source: '/:path*', headers: staticSecurityHeaders({ hsts: process.env.NODE_ENV === 'production' }) }];
  },
  // Not permanent: a browser would keep such an answer for good.
  async redirects() {
    return movedPages.map((page) => ({ ...page, permanent: false }));
  },
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiUrl}/api/:path*` }];
  },
};

export default config;
