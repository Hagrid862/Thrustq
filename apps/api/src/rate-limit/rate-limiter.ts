import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { RateLimitedException } from '../common/errors.js';
import { type Client, Database } from '../database/database.js';
import { rateLimitCounter } from '../database/schema.js';

/** One limit: at most `limit` hits per subject in each fixed window of `windowSeconds`. */
export interface RateLimit {
  /**
   * Starts the counter's key, as `<name>:<subject>`, e.g. `sign_in:email`. Unique per limit: two limits with one name
   * would share their counters.
   */
  readonly name: string;
  readonly limit: number;
  readonly windowSeconds: number;
}

export type RateLimitResult = { allowed: true } | { allowed: false; retryAfterSeconds: number };

// Windows start at multiples of their length since this instant, the same for every limit.
const ORIGIN = sql`timestamptz '2000-01-01 00:00:00+00'`;

/**
 * Fixed-window rate limits with counters in PostgreSQL (ADR 0003, `rate_limit_counter`). Every hit is one upsert,
 * so parallel hits on any number of API instances are counted exactly and at most `limit` of them are allowed.
 * Windows follow the database clock. A past window's row is never read again, so it is harmless until the cleanup
 * job (#183) deletes it.
 *
 * Every hit counts, allowed or not: a caller who keeps going over the limit stays over it until the window ends.
 */
@Injectable()
export class RateLimiter {
  constructor(private readonly database: Database) {}

  /**
   * Counts one hit of `subject` and says whether it is within the limit. `subject` goes into the key as it is, so
   * pass a hash for anything personal like an email address. Pass `client` to count inside a transaction.
   */
  async hit(limit: RateLimit, subject: string, client: Client = this.database.db): Promise<RateLimitResult> {
    const window = sql`make_interval(secs => ${limit.windowSeconds})`;
    const windowStart = sql`date_bin(${window}, now(), ${ORIGIN})`;
    const { rows } = await client.execute<{ count: number; retry_after: string }>(sql`
      insert into ${rateLimitCounter} (key, window_start, count)
      values (${`${limit.name}:${subject}`}, ${windowStart}, 1)
      on conflict (key, window_start) do update set count = ${rateLimitCounter}.count + 1
      returning count, extract(epoch from window_start + ${window} - now()) as retry_after`);
    const [row] = rows;
    if (!row) throw new Error('The rate limit counter returned no row');
    if (row.count <= limit.limit) return { allowed: true };
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(Number(row.retry_after))) };
  }

  /** `hit`, throwing `RateLimitedException` (429 `rate_limited`, with `Retry-After`) when over the limit. */
  async enforce(limit: RateLimit, subject: string, client?: Client): Promise<void> {
    const result = await this.hit(limit, subject, client);
    if (!result.allowed) throw new RateLimitedException(result.retryAfterSeconds);
  }
}
