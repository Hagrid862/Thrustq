import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Database } from '../database/database.js';
import { rateLimitCounter } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { nextSequence } from '../test/factories.js';
import { type RateLimit, RateLimiter } from './rate-limiter.js';

describe.runIf(hasTestDatabase)('RateLimiter', () => {
  const database = setupTestDatabase();
  const limiter = () => new RateLimiter({ db: database.db } as Database);
  const limit = (overrides: Partial<RateLimit> = {}): RateLimit => ({
    name: `test:${nextSequence()}`,
    limit: 3,
    windowSeconds: 3600,
    ...overrides,
  });
  const countersOf = (name: string) =>
    database.db.execute<{ key: string; count: number }>(
      sql`select key, count from ${rateLimitCounter} where key like ${`${name}:%`} order by key`,
    );

  it('allows up to the limit in a window, then refuses with the time left in it', async () => {
    const l = limit();
    for (let i = 0; i < 3; i++) expect(await limiter().hit(l, 'a')).toEqual({ allowed: true });
    const refused = await limiter().hit(l, 'a');
    expect(refused.allowed).toBe(false);
    if (!refused.allowed) {
      expect(refused.retryAfterSeconds).toBeGreaterThanOrEqual(1);
      expect(refused.retryAfterSeconds).toBeLessThanOrEqual(3600);
    }
  });

  it('counts subjects and limits separately', async () => {
    const l = limit({ limit: 1 });
    expect((await limiter().hit(l, 'a')).allowed).toBe(true);
    expect((await limiter().hit(l, 'b')).allowed).toBe(true);
    expect((await limiter().hit(limit({ limit: 1 }), 'a')).allowed).toBe(true);
    expect((await limiter().hit(l, 'a')).allowed).toBe(false);
  });

  it('allows exactly the limit when many hits arrive at once', async () => {
    const l = limit({ limit: 5 });
    // Separate pool connections, so the upserts really run in parallel.
    const results = await Promise.all(Array.from({ length: 20 }, () => limiter().hit(l, 'a')));
    expect(results.filter((result) => result.allowed)).toHaveLength(5);
    expect((await countersOf(l.name)).rows).toEqual([{ key: `${l.name}:a`, count: 20 }]);
  });

  it('starts over in the next window, whatever is left of the old one', async () => {
    const l = limit({ limit: 1 });
    expect((await limiter().hit(l, 'a')).allowed).toBe(true);
    expect((await limiter().hit(l, 'a')).allowed).toBe(false);
    // As if the window had passed: the row now belongs to the previous one.
    await database.db.execute(
      sql`update ${rateLimitCounter} set window_start = window_start - interval '1 hour' where key = ${`${l.name}:a`}`,
    );
    expect((await limiter().hit(l, 'a')).allowed).toBe(true);
    expect((await limiter().hit(l, 'a')).allowed).toBe(false);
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
    const subjects = async () => (await countersOf(l.name)).rows.map((row) => row.key.slice(l.name.length + 1));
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
    await limiter().enforce(l, 'a');
    await expect(limiter().enforce(l, 'a')).rejects.toMatchObject({
      status: 429,
      retryAfterSeconds: expect.any(Number),
    });
  });
});
