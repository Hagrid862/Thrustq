import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts'],
    // The second switch of the test-only actor resolver (src/actor/actor-resolver.ts). Set here and nowhere else.
    env: { ALLOW_TEST_ACTOR: '1' },
    // Creates the migrated template database that every test file copies (src/test/database.ts).
    globalSetup: ['src/test/global-setup.ts'],
  },
});
