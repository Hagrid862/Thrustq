import { Inject, Injectable } from '@nestjs/common';
import { CONFIG, type Config } from '../config/config.js';
import { type RateLimit, RateLimiter } from '../rate-limit/rate-limiter.js';

/** The browser's counter, so `rate_limit_counter.key` reads `person_request:<user id>`. */
export const PERSON_REQUEST_LIMIT_NAME = 'person_request';
/** The counter of the person's API tokens, all of them together: `person_token_request:<user id>`. */
export const PERSON_TOKEN_REQUEST_LIMIT_NAME = 'person_token_request';
const WINDOW_SECONDS = 60;

/**
 * Requests per signed-in person and minute (P19), over every route that is not `@Public()`, `sync/push` and
 * `sync/pull` included. The session cookie and API tokens are counted apart, each up to `PERSON_REQUEST_LIMIT` (600 by
 * default): whatever a token does, the browser can still reach the route that revokes it. The subject is the user id
 * (not personal data in the key: it is the same id the rest of the database uses).
 *
 * Its own provider, so the modules that list `ActorGuard` in `@UseGuards` get it through `ActorModule` and need
 * neither the rate limiter nor the config.
 */
@Injectable()
export class PersonLimiter {
  constructor(
    private readonly rateLimiter: RateLimiter,
    @Inject(CONFIG) private readonly config: Pick<Config, 'PERSON_REQUEST_LIMIT'>,
  ) {}

  /** Counts one request of `userId`. Over the limit it throws `RateLimitedException` (429 with `Retry-After`). */
  async count(userId: string, via: 'session' | 'api_token'): Promise<void> {
    const limit: RateLimit = {
      name: via === 'session' ? PERSON_REQUEST_LIMIT_NAME : PERSON_TOKEN_REQUEST_LIMIT_NAME,
      limit: this.config.PERSON_REQUEST_LIMIT,
      windowSeconds: WINDOW_SECONDS,
    };
    await this.rateLimiter.enforce(limit, userId);
  }
}
