import { type SQL, sql } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { rateLimitCounter } from '../database/schema.js';
import type { RateLimit } from '../rate-limit/rate-limiter.js';

// Rate limit windows are fixed and follow the database's clock (`RateLimiter`), so hits on either side of a boundary
// are counted apart. A test that counts up to a limit request by request can straddle two windows and reach it in
// neither. These two write the counters for the running window and the next one, so that the request after them finds
// the same count whichever of the two it lands in. Call one of them between the requests that must count together.

type Db = Database['db'];
/** The part of a limit that decides its keys and windows. A wrong `windowSeconds` writes rows nothing reads. */
type Windows = Pick<RateLimit, 'name' | 'windowSeconds'>;

async function writeCounts(db: Db, limit: Windows, count: SQL): Promise<void> {
  const window = sql`make_interval(secs => ${limit.windowSeconds})`;
  const { rowCount } = await db.execute(sql`
    insert into ${rateLimitCounter} (key, window_start, count)
    select key, date_bin(${window}, now(), timestamptz '2000-01-01 00:00:00+00') + n * ${window}, ${count}
    from ${rateLimitCounter}, generate_series(0, 1) as n
    where starts_with(key, ${`${limit.name}:`})
    group by key, n
    on conflict (key, window_start) do update set count = excluded.count`);
  if (!rowCount) throw new Error(`Nothing was counted for ${limit.name}`);
}

/** What has been counted under `limit` so far stays counted when the running window ends. */
export const carryCounts = (db: Db, limit: Windows) => writeCounts(db, limit, sql`max(count)`);

/** As if every subject counted under `limit` so far had had `count` hits. */
export const setCounts = (db: Db, limit: Windows, count: number) => writeCounts(db, limit, sql`${count}::int`);
