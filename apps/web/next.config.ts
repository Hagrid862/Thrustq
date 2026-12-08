import path from 'node:path';
import type { NextConfig } from 'next';

// One public origin (ADR 0003): the web app forwards /api/* to the API. No logic here.
// Next reads rewrites at build time, so API_URL must be set when building.
const apiUrl = process.env.API_URL ?? 'http://127.0.0.1:3001';

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiUrl}/api/:path*` }];
  },
};

export default config;
