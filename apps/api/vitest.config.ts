import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts'],
    // Creates the migrated template database that every test file copies (src/test/database.ts).
    globalSetup: ['src/test/global-setup.ts'],
  },
});
