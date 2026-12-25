import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts'],
    // Every test file holds several Postgres pools (the harness, the app, pg-boss), so one worker per core runs past the
    // server's 100 connections on a many-core machine. Smaller machines get cores minus one, the default of `vitest run`
    // (watch mode would default to half the cores).
    maxWorkers: Math.min(4, Math.max(availableParallelism() - 1, 1)),
    // Gives the API's tests the `x-test-user-id` header (src/test/actor.ts). The app itself knows only the cookie.
    setupFiles: ['src/test/setup.ts'],
    // Creates the migrated template database that every test file copies (src/test/database.ts).
    globalSetup: ['src/test/global-setup.ts'],
    // Dropping the per-file test database in afterAll (src/test/database.ts) can take longer than the 10 s default
    // on a busy CI runner, which failed `check` with a HookTimeoutError.
    hookTimeout: 30_000,
  },
});
