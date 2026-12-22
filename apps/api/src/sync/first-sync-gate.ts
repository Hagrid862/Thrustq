import { Inject, Injectable } from '@nestjs/common';
import { ServerBusyException } from '../common/errors.js';
import { CONFIG, type Config } from '../config/config.js';

/** The `Retry-After` of a first sync that found no place in time. */
export const FIRST_SYNC_RETRY_SECONDS = 5;

/**
 * The most bytes of finished first syncs that may wait to be sent. A slow reader keeps its answer in memory after it is
 * built; past this, no other is built until some have gone out.
 */
export const FIRST_SYNC_UNSENT_BYTES = 256 * 1024 * 1024;

/**
 * When that much is waiting and somebody else waits for a place, an answer is cut off if it has been going out longer
 * than `GRACE` plus the time its bytes take at `FLOOR`. The floor is far below an ordinary slow line, so only a reader
 * that is all but idle is cut. With a high one, slow readers cut each other over and over and none of them finished.
 */
export const FIRST_SYNC_SEND_GRACE_MS = 60_000;
export const FIRST_SYNC_SEND_FLOOR_BYTES_PER_SECOND = 16 * 1024;

/** The place of one first sync, from the start of its build until its answer has gone out. */
export interface FirstSyncPlace {
  /**
   * The answer is built and `bytes` long: the next one can be built while this one is sent. `cut` drops the connection
   * it goes out on, so the client asks again.
   */
  built(bytes: number, cut: () => void): void;
  /** Sent, or given up. Safe to call more than once. */
  done(): void;
}

interface Waiter {
  readonly userId: string;
  grant(): void;
}

/** A built answer on its way out. */
interface Sending {
  /** When it has had its time. */
  readonly until: number;
  cut(): void;
  /** Frees the place without admitting anyone. */
  free(): void;
}

/**
 * How many first syncs (`cursor: null`) the API answers at once (#616). One reads the whole workspace, holding a
 * database connection for seconds and memory for its rows and answer, so a crowd of them at the same time took the
 * connection pool and gigabytes of memory, and every other request failed with them. Here at most `FIRST_SYNC_CONCURRENCY` are built at a time, the others wait in order
 * of arrival, and one that waits longer than `FIRST_SYNC_WAIT_SECONDS` is answered `503` with `Retry-After`, which
 * every client retries. A person has one at a time, so one person's tabs and scripts can't take every place.
 *
 * Counted in this process: the limit is per API instance, like the memory and the pool it protects.
 */
@Injectable()
export class FirstSyncGate {
  private building = 0;
  private unsentBytes = 0;
  private readonly people = new Set<string>();
  private readonly waiting: Waiter[] = [];
  /** In the order they were built. */
  private readonly sending = new Set<Sending>();

  constructor(
    @Inject(CONFIG) private readonly config: Pick<Config, 'FIRST_SYNC_CONCURRENCY' | 'FIRST_SYNC_WAIT_SECONDS'>,
  ) {}

  /**
   * Waits for a place. Throws `ServerBusyException` when none is free in time, or when `signal` aborts (the client has
   * gone, so nobody reads the answer). The caller must call `done` on the place it gets.
   */
  enter(userId: string, signal: AbortSignal): Promise<FirstSyncPlace> {
    const busy = () => new ServerBusyException(FIRST_SYNC_RETRY_SECONDS);
    if (signal.aborted) return Promise.reject(busy());
    return new Promise((resolve, reject) => {
      const give = () => {
        this.waiting.splice(this.waiting.indexOf(waiter), 1);
        clearTimeout(timer);
        signal.removeEventListener('abort', give);
        reject(busy());
      };
      const waiter: Waiter = {
        userId,
        grant: () => {
          clearTimeout(timer);
          signal.removeEventListener('abort', give);
          resolve(this.take(userId));
        },
      };
      const timer = setTimeout(give, this.config.FIRST_SYNC_WAIT_SECONDS * 1000);
      signal.addEventListener('abort', give);
      this.waiting.push(waiter);
      this.admit();
    });
  }

  private take(userId: string): FirstSyncPlace {
    this.building++;
    this.people.add(userId);
    let building = true;
    let unsent = 0;
    let gone = false;
    let sending: Sending | null = null;
    const builtOnce = () => {
      if (!building) return;
      building = false;
      this.building--;
    };
    const free = () => {
      if (gone) return;
      gone = true;
      builtOnce();
      this.unsentBytes -= unsent;
      this.people.delete(userId);
      if (sending) this.sending.delete(sending);
    };
    return {
      built: (bytes, cut) => {
        if (gone || !building) return;
        builtOnce();
        unsent = bytes;
        this.unsentBytes += bytes;
        const allowed = FIRST_SYNC_SEND_GRACE_MS + (bytes / FIRST_SYNC_SEND_FLOOR_BYTES_PER_SECOND) * 1000;
        sending = { until: Date.now() + allowed, cut, free };
        this.sending.add(sending);
        this.admit();
      },
      done: () => {
        if (gone) return;
        free();
        this.admit();
      },
    };
  }

  /** Grants places in order of arrival, passing over a person who has one already. */
  private admit(): void {
    while (this.building < this.config.FIRST_SYNC_CONCURRENCY) {
      const next = this.waiting.findIndex((waiter) => !this.people.has(waiter.userId));
      if (next < 0) return;
      // Looked at when somebody asks or a place is freed. One that waits asks again, so no timer is needed.
      if (this.unsentBytes >= FIRST_SYNC_UNSENT_BYTES) {
        if (!this.cutOneHoldingUp()) return;
        continue;
      }
      const [waiter] = this.waiting.splice(next, 1);
      waiter?.grant();
    }
  }

  /** Cuts the oldest answer that has had its time, if there is one. */
  private cutOneHoldingUp(): boolean {
    const now = Date.now();
    for (const { until, cut, free } of this.sending) {
      if (now < until) continue;
      free();
      cut();
      return true;
    }
    return false;
  }
}
