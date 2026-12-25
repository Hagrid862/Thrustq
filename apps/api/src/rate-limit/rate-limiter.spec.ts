import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Client, Database } from '../database/database.js';
import { rateLimitCounter } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { nextSequence } from '../test/factories.js';
import { type RateLimit, RateLimiter, type RateLimitResult } from './rate-limiter.js';

describe.runIf(hasTestDatabase)('RateLimiter', () => {
  const database = setupTestDatabase();
  const limiter = () => new RateLimiter({ db: database.db } as Database);
  const limit = (overrides: Partial<RateLimit> = {}): RateLimit => ({
    name: `test:${nextSequence()}`,
    limit: 3,
    windowSeconds: 3600,
    ...overrides,
  });
  /** Hits that share one transaction share its `now()`, so no window can end between them. */
  const inOneWindow = (
    run: (hit: (limit: RateLimit, subject: string) => Promise<RateLimitResult>, tx: Client) => Promise<void>,
  ) => database.db.transaction((tx) => run((l, subject) => limiter().hit(l, subject, tx), tx));
  const countersOf = (name: string) =>
    database.db.execute<{ key: string; count: number }>(
      sql`select key, count from ${rateLimitCounter} where key like ${`${name}:%`} order by key`,
    );

  it('allows up to the limit in a window, then refuses with the time left in it', async () => {
    const l = limit();
    await inOneWindow(async (hit) => {
      for (let i = 0; i < 3; i++) expect(await hit(l, 'a')).toEqual({ allowed: true });
      const refused = await hit(l, 'a');
      expect(refused.allowed).toBe(false);
      if (!refused.allowed) {
        expect(refused.retryAfterSeconds).toBeGreaterThanOrEqual(1);
        expect(refused.retryAfterSeconds).toBeLessThanOrEqual(3600);
      }
    });
  });

  it('counts subjects and limits separately', async () => {
    const l = limit({ limit: 1 });
    await inOneWindow(async (hit) => {
      expect((await hit(l, 'a')).allowed).toBe(true);
      expect((await hit(l, 'b')).allowed).toBe(true);
      expect((await hit(limit({ limit: 1 }), 'a')).allowed).toBe(true);
      expect((await hit(l, 'a')).allowed).toBe(false);
    });
  });

  it('allows exactly the limit when many hits arrive at once', async () => {
    const l = limit({ limit: 5 });
    // Separate pool connections, so the upserts really run in parallel.
    const results = await Promise.all(Array.from({ length: 20 }, () => limiter().hit(l, 'a')));
    // One row, unless the hour ended during the burst: then each window allows its own five.
    const { rows } = await countersOf(l.name);
    expect(rows.length).toBeLessThanOrEqual(2);
    for (const row of rows) expect(row.key).toBe(`${l.name}:a`);
    expect(rows.reduce((sum, row) => sum + row.count, 0)).toBe(20);
    expect(results.filter((result) => result.allowed)).toHaveLength(
      rows.reduce((allowed, row) => allowed + Math.min(row.count, 5), 0),
    );
  });

  it('starts over in the next window, whatever is left of the old one', async () => {
    const l = limit({ limit: 1 });
    await inOneWindow(async (hit, tx) => {
      expect((await hit(l, 'a')).allowed).toBe(true);
      expect((await hit(l, 'a')).allowed).toBe(false);
      // As if the window had passed: the row now belongs to the previous one.
      await tx.execute(
        sql`update ${rateLimitCounter} set window_start = window_start - interval '1 hour' where key = ${`${l.name}:a`}`,
      );
      expect((await hit(l, 'a')).allowed).toBe(true);
      expect((await hit(l, 'a')).allowed).toBe(false);
    });
  });

  it('aligns windows to their length, so every instance and every hit agrees on them', async () => {
    const l = limit({ windowSeconds: 60 });
    await limiter().hit(l, 'a');
    const { rows } = await database.db.execute<{ aligned: boolean }>(
      sql`select extract(epoch from window_start)::bigint % 60 = 0 as aligned from ${rateLimitCounter}
          where key = ${`${l.name}:a`}`,
    );
    expect(rows).toEqual([{ aligned: true }]);
  });

  it('deletes the rows of windows that ended, once an hour at most', async () => {
    const l = limit();
    const insert = (subject: string, age: string) =>
      database.db.execute(
        sql`insert into ${rateLimitCounter} (key, window_start, count)
            values (${`${l.name}:${subject}`}, now() - ${age}::interval, 1)`,
      );
    // Once each: two hits of `a` are two rows when the hour ends between them.
    const subjects = async () => [
      ...new Set((await countersOf(l.name)).rows.map((row) => row.key.slice(l.name.length + 1))),
    ];
    await insert('old', '25 hours');
    // Could still be the current window of a one-day limit.
    await insert('recent', '23 hours');

    const instance = limiter();
    await instance.hit(l, 'a');
    expect(await subjects()).toEqual(['a', 'recent']);

    await insert('old', '25 hours');
    await instance.hit(l, 'a');
    expect(await subjects()).toEqual(['a', 'old', 'recent']);
  });

  it('refuses a window longer than the sweep keeps', async () => {
    await expect(limiter().hit(limit({ windowSeconds: 86_401 }), 'a')).rejects.toThrow(/over a day/);
  });

  it('throws a 429 from enforce once over the limit', async () => {
    const l = limit({ limit: 1 });
    await database.db.transaction(async (tx) => {
      await limiter().enforce(l, 'a', tx);
      await expect(limiter().enforce(l, 'a', tx)).rejects.toMatchObject({
        status: 429,
        retryAfterSeconds: expect.any(Number),
      });
    });
  });
});
