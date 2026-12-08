import { defineConfig } from 'drizzle-kit';

// Used by `pnpm --filter @thrustq/api db:generate`, which writes a migration from the schema.
// Migrations are applied by src/database/migrate.ts, not by drizzle-kit, so the production image needs no dev tools.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/database/schema.ts',
  out: './migrations',
  casing: 'snake_case',
});
