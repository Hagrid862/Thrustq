import { defineConfig } from 'vitest/config';

// Vitest tests the helpers in support/. The Playwright specs in tests/ run with `pnpm --filter @thrustq/e2e e2e`.
export default defineConfig({ test: { include: ['support/**/*.test.ts'] } });
