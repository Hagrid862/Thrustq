import { Injectable, Logger } from '@nestjs/common';
import { and, eq, lt, sql } from 'drizzle-orm';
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

/** The longest window a limit may have. So a row that started longer ago than this belongs to a window that ended. */
export const MAX_WINDOW_SECONDS = 86_400;

// How often one API instance deletes the rows of ended windows.
const SWEEP_EVERY_MS = 3_600_000;

// Windows start at multiples of their length since this instant, the same for every limit.
const ORIGIN = sql`timestamptz '2000-01-01 00:00:00+00'`;

/**
 * Fixed-window rate limits with counters in PostgreSQL (ADR 0003, `rate_limit_counter`). Every hit is one upsert,
 * so parallel hits on any number of API instances are counted exactly and at most `limit` of them are allowed.
 * Windows follow the database clock and are fixed, not sliding: hits either side of a boundary count separately.
 *
 * A past window's row is never read again. So the table doesn't grow without end, a hit deletes the rows older than
 * `MAX_WINDOW_SECONDS`, at most once an hour per instance.
 *
 * Every hit counts, allowed or not: a caller who keeps going over the limit stays over it until the window ends.
 */
@Injectable()
export class RateLimiter {
  private readonly logger = new Logger(RateLimiter.name);
  private nextSweep = 0;

  constructor(private readonly database: Database) {}

  /**
   * Counts one hit of `subject` and says whether it is within the limit. `subject` goes into the key as it is, so
   * pass a hash for anything personal like an email address. Pass `client` to count inside a transaction.
   */
  async hit(limit: RateLimit, subject: string, client?: Client): Promise<RateLimitResult> {
    if (limit.windowSeconds > MAX_WINDOW_SECONDS) throw new Error(`The window of ${limit.name} is over a day`);
    // Not from inside a caller's transaction: the sweep would need a second connection while it holds one.
    if (!client) await this.sweep();
    const window = sql`make_interval(secs => ${limit.windowSeconds})`;
    const windowStart = sql`date_bin(${window}, now(), ${ORIGIN})`;
    const { rows } = await (client ?? this.database.db).execute<{ count: number; retry_after: string }>(sql`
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

  /** Whether `subject` has had all its hits of the current window. Counts nothing, for a limit on failures only. */
  async isUsedUp(limit: RateLimit, subject: string, client?: Client): Promise<boolean> {
    const windowStart = sql`date_bin(make_interval(secs => ${limit.windowSeconds}), now(), ${ORIGIN})`;
    const [row] = await (client ?? this.database.db)
      .select({ count: rateLimitCounter.count })
      .from(rateLimitCounter)
      .where(and(eq(rateLimitCounter.key, `${limit.name}:${subject}`), eq(rateLimitCounter.windowStart, windowStart)));
    return row !== undefined && row.count >= limit.limit;
  }

  /** Forgets the hits of `subject` in the current window, so it has its whole limit again. */
  async reset(limit: RateLimit, subject: string): Promise<void> {
    const windowStart = sql`date_bin(make_interval(secs => ${limit.windowSeconds}), now(), ${ORIGIN})`;
    await this.database.db
      .delete(rateLimitCounter)
      .where(and(eq(rateLimitCounter.key, `${limit.name}:${subject}`), eq(rateLimitCounter.windowStart, windowStart)));
  }

  /** Deletes the rows of windows that have ended for certain. A failure doesn't fail the request. */
  private async sweep(): Promise<void> {
    if (Date.now() < this.nextSweep) return;
    this.nextSweep = Date.now() + SWEEP_EVERY_MS;
    try {
      await this.database.db
        .delete(rateLimitCounter)
        .where(lt(rateLimitCounter.windowStart, sql`now() - make_interval(secs => ${MAX_WINDOW_SECONDS})`));
    } catch (error) {
      this.logger.warn({ event: 'rate_limit_sweep_failed', error: error instanceof Error ? error.name : 'unknown' });
    }
  }
}
