import { sql } from 'drizzle-orm';
import { describe, expect, inject, it } from 'vitest';
import { probes } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from './database.js';
import { createProbe } from './factories.js';

// isolation-a.spec.ts and isolation-b.spec.ts are the same test. Whichever runs second, in parallel or not, would
// see the other's row if the two files shared a database.
describe.runIf(hasTestDatabase)('test database isolation, file B', () => {
  const database = setupTestDatabase();

  it('sees only the rows this file wrote', async () => {
    const mine = await createProbe(database.db, { label: 'isolation file B' });
    expect(await database.db.select().from(probes)).toEqual([mine]);
  });

  it('runs in its own database, not in the one DATABASE_URL names', async () => {
    const result = await database.db.execute<{ name: string }>(sql`select current_database() as name`);
    const adminDatabase = new URL(inject('testDatabase')?.adminUrl ?? '').pathname.slice(1);
    expect(result.rows[0]?.name).toMatch(/^thrustq_test_[0-9a-f]+$/);
    expect(result.rows[0]?.name).not.toBe(adminDatabase);
  });
});
