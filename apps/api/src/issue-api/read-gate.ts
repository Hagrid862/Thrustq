import { ServiceUnavailableException } from '@nestjs/common';
import { RateLimitedException } from '../common/errors.js';

/**
 * Limits the searches that scan every visible text (the search, and a list with `q`): at most `max` at a time in this
 * process, the others wait their turn (a caller holds at most three places, and nobody waits more than ten seconds)
 * without holding a database connection, and past `maxWaiting` waiting a request is refused with `429`. So a loop of searches by one token can't take the pool that the sync and the sign-in share. A
 * search that runs past the statement timeout is cancelled by the database and answered `503`, which says what to do.
 */
export class ReadGate {
  private running = 0;
  private readonly waiting: { readonly who: string; readonly go: () => void }[] = [];
  /** How many of each caller are running or waiting. */
  private readonly held = new Map<string, number>();

  constructor(
    private readonly max: number,
    private readonly maxWaiting: number,
    /** At most this many per caller, running and waiting together: one caller can't fill the queue. */
    private readonly perCaller = 3,
    /** A request that has waited this long is refused, so a queue never makes a caller wait for ever. */
    private readonly maxWaitMs = 10_000,
  ) {}

  async run<T>(who: string, work: () => Promise<T>): Promise<T> {
    const mine = this.held.get(who) ?? 0;
    if (mine >= this.perCaller) throw new RateLimitedException(2);
    if (this.running >= this.max && this.waiting.length >= this.maxWaiting) throw new RateLimitedException(2);
    this.held.set(who, mine + 1);
    try {
      if (this.running >= this.max) await this.wait(who);
      else this.running++;
    } catch (error) {
      this.release(who);
      throw error;
    }
    try {
      return await work();
    } catch (error) {
      throw isCancelled(error) ? new TooExpensive() : error;
    } finally {
      this.release(who);
      const next = this.waiting.shift();
      if (next) next.go();
      else this.running--;
    }
  }

  /** Waits for a slot, which a finished run hands over (so `running` stays counted), or gives up after `maxWaitMs`. */
  private wait(who: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const entry = {
        who,
        go: () => {
          clearTimeout(timer);
          resolve();
        },
      };
      const timer = setTimeout(() => {
        this.waiting.splice(this.waiting.indexOf(entry), 1);
        reject(new RateLimitedException(2));
      }, this.maxWaitMs);
      this.waiting.push(entry);
    });
  }

  private release(who: string): void {
    const left = (this.held.get(who) ?? 1) - 1;
    if (left <= 0) this.held.delete(who);
    else this.held.set(who, left);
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
    super('There is too much text to search in 5 seconds: the search was cancelled');
  }
}

/** One gate for the process, shared by the search and the list. */
export const expensiveReads = new ReadGate(3, 50, 3, 10_000);
