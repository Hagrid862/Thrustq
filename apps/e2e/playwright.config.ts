import { defineConfig, devices } from '@playwright/test';
import { appUrl } from './support/stack';

const ci = Boolean(process.env.CI);

/**
 * End-to-end tests against the production Docker images (docs/guides/setup.md#end-to-end-tests). `global-setup.ts`
 * starts them, unless `E2E_STACK=external` says they are already running (CI builds them in a step of its own).
 */
export default defineConfig({
  testDir: './tests',
  // Every test starts as a fresh install and resets the one database, so they run one after the other.
  workers: 1,
  fullyParallel: false,
  forbidOnly: ci,
  // No retries: a test that passes on the second try is a flaky test, and it should fail.
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: ci ? [['list'], ['github'], ['html', { open: 'never' }]] : [['list'], ['html', { open: 'never' }]],
  globalSetup: './global-setup.ts',
  globalTeardown: './global-teardown.ts',
  use: {
    baseURL: appUrl,
    // Traces are kept for failed tests only; CI uploads them (see .github/workflows/ci.yml).
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
