import { ServiceUnavailableException } from '@nestjs/common';
import { RateLimitedException } from '../common/errors.js';

/**
 * Limits the searches that scan every visible text (the search, and a list with `q`): at most `max` at a time in this
 * process, the others wait their turn without holding a database connection, and past `maxWaiting` waiting a request is
 * refused with `429`. So a loop of searches by one token can't take the pool that the sync and the sign-in share. A
 * search that runs past the statement timeout is cancelled by the database and answered `503`, which says what to do.
 */
export class ReadGate {
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(
    private readonly max: number,
    private readonly maxWaiting: number,
  ) {}

  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.running >= this.max) {
      if (this.waiting.length >= this.maxWaiting) throw new RateLimitedException(2);
      await new Promise<void>((resolve) => this.waiting.push(resolve));
    } else {
      this.running++;
    }
    try {
      return await work();
    } catch (error) {
      throw isCancelled(error) ? new TooExpensive() : error;
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.running--;
    }
  }
}

/** PostgreSQL's `query_canceled` (`57014`), which Drizzle may wrap in `cause`. */
function isCancelled(error: unknown): boolean {
  for (let current = error, depth = 0; current && depth < 4; depth++) {
    if ((current as { code?: unknown }).code === '57014') return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/** 503: the search is too expensive for the time it may take. Not a bug, and the same request will fail again. */
class TooExpensive extends ServiceUnavailableException {
  constructor() {
    super('The search took too long and was cancelled: use fewer words, or longer ones');
  }
}

/** One gate for the process, shared by the search and the list. */
export const expensiveReads = new ReadGate(3, 50);
