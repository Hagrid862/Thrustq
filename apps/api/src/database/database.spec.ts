import { describe, expect, it } from 'vitest';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createUser } from '../test/factories.js';
import { transaction } from './database.js';
import { user } from './schema.js';

describe.runIf(hasTestDatabase)('transaction', () => {
  const database = setupTestDatabase();

  it('commits when the work resolves and returns its result', async () => {
    const row = await transaction(database.db, (tx) => createUser(tx, { name: 'committed' }));
    expect(await database.db.select().from(user)).toContainEqual(row);
  });

  it('rolls back every write when the work throws', async () => {
    const before = await database.db.select().from(user);
    const failing = transaction(database.db, async (tx) => {
      await createUser(tx, { name: 'rolled back 1' });
      await createUser(tx, { name: 'rolled back 2' });
      throw new Error('boom');
    });
    await expect(failing).rejects.toThrow('boom');
    expect(await database.db.select().from(user)).toEqual(before);
  });

  it('fills database defaults through the factory', async () => {
    const row = await createUser(database.db);
    expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(row.createdAt).toBeInstanceOf(Date);
    expect(row.email).toMatch(/^person-\d+@example\.test$/);
  });
});
