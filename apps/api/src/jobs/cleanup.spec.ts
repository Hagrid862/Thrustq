import { randomBytes, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { clientMutationResult, session, signInRequest } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createUser } from '../test/factories.js';
import { CLEANUP_TARGETS, cleanUp, deleteInBatches } from './cleanup.js';

// Times relative to the database clock, which is what the cleanup compares with.
const ago = (interval: string) => sql`now() - ${interval}::interval`;
const ahead = (interval: string) => sql`now() + ${interval}::interval`;

describe.runIf(hasTestDatabase)('the cleanup', () => {
  const database = setupTestDatabase();
  let userId: string;

  beforeEach(async () => {
    // Each test starts from no rows of the cleaned tables (the file shares one database).
    await database.db.delete(signInRequest);
    await database.db.delete(session);
    await database.db.delete(clientMutationResult);
    userId = (await createUser(database.db)).id;
  });

  const addSignInRequest = (label: string, expiresAt: ReturnType<typeof ago>, consumed = false) =>
    database.db.insert(signInRequest).values({
      email: `${label}@example.test`,
      tokenHash: randomBytes(32),
      codeHmac: randomBytes(32),
      expiresAt: expiresAt as never,
      consumedAt: consumed ? (sql`now()` as never) : null,
    });
  const addSession = (label: string, expiresAt: ReturnType<typeof ago>, revoked = false) =>
    database.db.insert(session).values({
      userId,
      tokenHash: randomBytes(32),
      expiresAt: expiresAt as never,
      revokedAt: revoked ? (sql`now()` as never) : null,
      userAgent: label,
    });
  const addMutationResult = (name: string, createdAt: ReturnType<typeof ago>) =>
    database.db.insert(clientMutationResult).values({
      clientId: randomUUID(),
      mutationId: randomUUID(),
      userId,
      name,
      outcome: 'applied',
      result: {},
      createdAt: createdAt as never,
    });

  const remaining = async () => ({
    signInRequests: (await database.db.select({ email: signInRequest.email }).from(signInRequest))
      .map((row) => row.email)
      .sort(),
    sessions: (await database.db.select({ label: session.userAgent }).from(session)).map((row) => row.label).sort(),
    mutationResults: (await database.db.select({ name: clientMutationResult.name }).from(clientMutationResult))
      .map((row) => row.name)
      .sort(),
  });

  async function seed() {
    await addSignInRequest('expired', ago('1 minute'));
    await addSignInRequest('expired-used', ago('1 hour'), true);
    await addSignInRequest('live', ahead('10 minutes'));
    await addSignInRequest('live-used', ahead('10 minutes'), true);
    await addSession('expired', ago('1 second'));
    await addSession('expired-revoked', ago('1 day'), true);
    await addSession('live', ahead('29 days'));
    // data-model.md: a revoked session is deleted after its expiry, not when it is revoked.
    await addSession('live-revoked', ahead('29 days'), true);
    await addMutationResult('old', ago('31 days'));
    await addMutationResult('recent', ago('29 days'));
  }

  it('removes only expired rows: past sign-in requests and sessions, mutation results over 30 days old', async () => {
    await seed();
    expect(await cleanUp(database.db)).toEqual({ signInRequests: 2, sessions: 2, mutationResults: 1 });
    expect(await remaining()).toEqual({
      signInRequests: ['live-used@example.test', 'live@example.test'],
      sessions: ['live', 'live-revoked'],
      mutationResults: ['recent'],
    });
  });

  it('is idempotent: running it again, or twice at once, removes nothing more', async () => {
    await seed();
    const [first, second] = await Promise.all([cleanUp(database.db), cleanUp(database.db)]);
    // Together they removed each expired row once.
    expect({
      signInRequests: first.signInRequests + second.signInRequests,
      sessions: first.sessions + second.sessions,
      mutationResults: first.mutationResults + second.mutationResults,
    }).toEqual({ signInRequests: 2, sessions: 2, mutationResults: 1 });
    const after = await remaining();

    expect(await cleanUp(database.db)).toEqual({ signInRequests: 0, sessions: 0, mutationResults: 0 });
    expect(await remaining()).toEqual(after);
  });

  it('deletes in bounded batches and stops after the last batch of a run', async () => {
    for (let i = 0; i < 5; i++) await addSession(`expired-${i}`, ago('1 hour'));
    const { table, expired } = CLEANUP_TARGETS.sessions;

    expect(await deleteInBatches(database.db, table, expired, { batchSize: 2, maxBatches: 1 })).toBe(2);
    expect((await remaining()).sessions).toHaveLength(3);
    // The next run takes the rest, two at a time.
    expect(await deleteInBatches(database.db, table, expired, { batchSize: 2 })).toBe(3);
    expect((await remaining()).sessions).toEqual([]);
  });

  it('stops between batches when its run is aborted', async () => {
    for (let i = 0; i < 3; i++) await addSession(`expired-${i}`, ago('1 hour'));
    const { table, expired } = CLEANUP_TARGETS.sessions;
    const aborted = AbortSignal.abort();
    expect(await deleteInBatches(database.db, table, expired, { batchSize: 1, signal: aborted })).toBe(0);
    expect((await remaining()).sessions).toHaveLength(3);
  });

  it('skips a row another transaction holds instead of waiting for it, and takes it on the next run', async () => {
    await addSession('held', ago('1 hour'));
    await addSession('free', ago('1 hour'));
    const pool = database.openPool(1);
    const holder = await pool.connect();
    try {
      await holder.query('begin');
      await holder.query(`select 1 from session where user_agent = 'held' for update`);
      // Would hang (and time the test out) if the cleanup waited for the lock.
      expect((await cleanUp(database.db)).sessions).toBe(1);
      expect((await remaining()).sessions).toEqual(['held']);
    } finally {
      await holder.query('rollback');
      holder.release();
    }
    expect((await cleanUp(database.db)).sessions).toBe(1);
    expect((await remaining()).sessions).toEqual([]);
  });
});
