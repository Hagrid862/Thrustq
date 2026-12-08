import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts'],
    // Gives the API's tests the `x-test-user-id` header (src/test/actor.ts). The app itself knows only the cookie.
    setupFiles: ['src/test/setup.ts'],
    // Creates the migrated template database that every test file copies (src/test/database.ts).
    globalSetup: ['src/test/global-setup.ts'],
  },
});
