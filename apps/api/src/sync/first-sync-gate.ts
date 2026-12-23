import { Inject, Injectable } from '@nestjs/common';
import { ServerBusyException } from '../common/errors.js';
import { CONFIG, type Config } from '../config/config.js';

/** The `Retry-After` of a first sync that found no place in time. */
export const FIRST_SYNC_RETRY_SECONDS = 5;

/**
 * The most bytes of finished answers that may wait to be sent. They wait compressed, the large ones in temporary files
 * (`AnswerSpool`), so this is far more than the readers of one busy moment need. Past it no other is built until some
 * have gone out.
 */
export const FIRST_SYNC_UNSENT_BYTES = 1024 * 1024 * 1024;

/**
 * When that much is waiting and somebody else waits for a place, an answer is cut off if it has been going out longer
 * than `GRACE` plus the time its bytes take at `FLOOR`. The floor is far below an ordinary slow line, so only a reader
 * that is all but idle is cut. With a high one, slow readers cut each other over and over and none of them finished.
 */
export const FIRST_SYNC_SEND_GRACE_MS = 60_000;
export const FIRST_SYNC_SEND_FLOOR_BYTES_PER_SECOND = 16 * 1024;

/** For this long after a turn, a person goes behind those who have had none. */
export const FIRST_SYNC_TURN_MEMORY_MS = 10 * 60_000;

/** For this long, a person who was not reached in time keeps the place in the line they had. */
export const FIRST_SYNC_PLACE_KEPT_MS = 2 * 60_000;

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
  /** When this person first asked for the turn they still wait for. */
  readonly since: number;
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
 * How many large pulls the API answers at once: first syncs (`cursor: null`, #616) and pulls with a cursor that read
 * about as much (#629). One holds a database connection for seconds and memory for its rows, so only
 * `FIRST_SYNC_CONCURRENCY` are built at a time and the others wait. A person has one at a time, so one person's tabs
 * and scripts can't take every place.
 *
 * The next turn goes to the person who has had none for the longest, and among those to the one who has waited longest.
 * One that waits longer than `FIRST_SYNC_WAIT_SECONDS` is told to come back, and keeps its place in the line.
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
  /** When each person was last given a place. */
  private readonly turns = new Map<string, number>();
  /** Those who left the line without a place: since when they had waited, and until when that counts. */
  private readonly left = new Map<string, { since: number; until: number }>();

  constructor(
    @Inject(CONFIG) private readonly config: Pick<Config, 'FIRST_SYNC_CONCURRENCY' | 'FIRST_SYNC_WAIT_SECONDS'>,
  ) {}

  /**
   * Waits for a place, `waitSeconds` at most. Throws `ServerBusyException` when none is free in time, or when `signal`
   * aborts (the client has gone, so nobody reads the answer). The caller must call `done` on the place it gets.
   */
  enter(
    userId: string,
    signal: AbortSignal,
    waitSeconds = this.config.FIRST_SYNC_WAIT_SECONDS,
  ): Promise<FirstSyncPlace> {
    const busy = () => new ServerBusyException(FIRST_SYNC_RETRY_SECONDS);
    if (signal.aborted) return Promise.reject(busy());
    return new Promise((resolve, reject) => {
      const kept = this.left.get(userId);
      const since = kept && kept.until > Date.now() ? kept.since : Date.now();
      const give = () => {
        this.waiting.splice(this.waiting.indexOf(waiter), 1);
        clearTimeout(timer);
        signal.removeEventListener('abort', give);
        this.left.set(userId, { since, until: Date.now() + FIRST_SYNC_PLACE_KEPT_MS });
        reject(busy());
      };
      const waiter: Waiter = {
        userId,
        since,
        grant: () => {
          clearTimeout(timer);
          signal.removeEventListener('abort', give);
          this.left.delete(userId);
          this.turns.set(userId, Date.now());
          resolve(this.take(userId));
        },
      };
      const timer = setTimeout(give, waitSeconds * 1000);
      signal.addEventListener('abort', give);
      this.waiting.push(waiter);
      this.admit();
    });
  }

  /** How many requests of this person are waiting for a place. */
  waitingFor(userId: string): number {
    return this.waiting.filter((waiter) => waiter.userId === userId).length;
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

  /** Grants places, passing over a person who has one already. */
  private admit(): void {
    while (this.building < this.config.FIRST_SYNC_CONCURRENCY) {
      const next = this.next();
      if (!next) return;
      // Looked at when somebody asks or a place is freed. One that waits asks again, so no timer is needed.
      if (this.unsentBytes >= FIRST_SYNC_UNSENT_BYTES) {
        if (!this.cutOneHoldingUp()) return;
        continue;
      }
      this.waiting.splice(this.waiting.indexOf(next), 1);
      next.grant();
    }
  }

  /** Who is next: the longest without a turn, then the longest in the line. */
  private next(): Waiter | undefined {
    const now = Date.now();
    for (const [userId, at] of this.turns) if (now - at >= FIRST_SYNC_TURN_MEMORY_MS) this.turns.delete(userId);
    for (const [userId, { until }] of this.left) if (now >= until) this.left.delete(userId);
    let next: Waiter | undefined;
    let best: [number, number] = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
    for (const waiter of this.waiting) {
      if (this.people.has(waiter.userId)) continue;
      const [turn, since] = [this.turns.get(waiter.userId) ?? 0, waiter.since];
      if (turn > best[0] || (turn === best[0] && since >= best[1])) continue;
      next = waiter;
      best = [turn, since];
    }
    return next;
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
