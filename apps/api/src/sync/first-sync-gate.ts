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
 * When that much is waiting and somebody else waits for a place, an answer is cut off if it has been going out for
 * `GRACE` and its reader has taken less than `BYTES_PER_SECOND` on average, or if it has been going out for `LIMIT`
 * however fast. Otherwise a couple of slow readers would stop every first sync for as long as they liked.
 */
export const FIRST_SYNC_SEND_GRACE_MS = 20_000;
export const FIRST_SYNC_SEND_BYTES_PER_SECOND = 256 * 1024;
export const FIRST_SYNC_SEND_LIMIT_MS = 120_000;

/** How often the gate looks again while somebody waits for answers to go out. */
const LOOK_AGAIN_MS = 1000;

/** How the gate watches one answer go out, and stops it. */
export interface FirstSyncSend {
  /** Bytes the network has taken so far. Only the difference between two calls counts. */
  sent(): number;
  /** Cuts the connection. The client asks again. */
  cut(): void;
}

/** The place of one first sync, from the start of its build until its answer has gone out. */
export interface FirstSyncPlace {
  /** The answer is built and `bytes` long: the next one can be built while this one is sent. */
  built(bytes: number, send: FirstSyncSend): void;
  /** Sent, or given up. Safe to call more than once. */
  done(): void;
}

interface Waiter {
  readonly userId: string;
  grant(): void;
}

/** A built answer on its way out. */
interface Sending {
  readonly since: number;
  /** `send.sent()` when it was built. */
  readonly from: number;
  readonly send: FirstSyncSend;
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
  private again: NodeJS.Timeout | null = null;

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
      built: (bytes, send) => {
        if (gone || !building) return;
        builtOnce();
        unsent = bytes;
        this.unsentBytes += bytes;
        sending = { since: Date.now(), from: send.sent(), send, free };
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
      if (this.unsentBytes >= FIRST_SYNC_UNSENT_BYTES) {
        if (this.cutOneHoldingUp()) continue;
        this.lookAgainLater();
        return;
      }
      const [waiter] = this.waiting.splice(next, 1);
      waiter?.grant();
    }
  }

  /** Cuts the oldest answer that has had its time, if there is one. */
  private cutOneHoldingUp(): boolean {
    const now = Date.now();
    for (const { since, from, send, free } of this.sending) {
      const age = now - since;
      const slow =
        age >= FIRST_SYNC_SEND_GRACE_MS && (send.sent() - from) * 1000 < age * FIRST_SYNC_SEND_BYTES_PER_SECOND;
      if (!slow && age < FIRST_SYNC_SEND_LIMIT_MS) continue;
      free();
      send.cut();
      return true;
    }
    return false;
  }

  private lookAgainLater(): void {
    if (this.again) return;
    this.again = setTimeout(() => {
      this.again = null;
      this.admit();
    }, LOOK_AGAIN_MS);
    this.again.unref();
  }
}
