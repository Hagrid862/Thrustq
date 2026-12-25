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

/** The most of those bytes that may wait in memory, which they only do when the temporary files can't be written. */
export const FIRST_SYNC_MEMORY_BYTES = 256 * 1024 * 1024;

/**
 * The most answers of one person that are built or on their way at once, so that a slow download on one device doesn't
 * keep another waiting. Only one of them is built at a time, and the second only while the room is less than half full.
 */
export const FIRST_SYNC_ANSWERS_PER_PERSON = 2;

/**
 * When that much is waiting and somebody else waits for a place, an answer is cut off if it has been going out longer
 * than `GRACE` plus the time its bytes take at `FLOOR`. The floor is far below an ordinary slow line, so only a reader
 * that is all but idle is cut. With a high one, slow readers cut each other over and over and none of them finished.
 */
export const FIRST_SYNC_SEND_GRACE_MS = 60_000;
export const FIRST_SYNC_SEND_FLOOR_BYTES_PER_SECOND = 16 * 1024;

/** For this long after a turn, a person goes behind those who have had none. */
export const FIRST_SYNC_TURN_MEMORY_MS = 10 * 60_000;

/** After this long in the line, an earlier turn no longer puts anyone behind. */
export const FIRST_SYNC_BEHIND_MS = 60_000;

/**
 * This many times in `FIRST_SYNC_TURN_MEMORY_MS`, an answer that didn't arrive doesn't count as a turn: a line that
 * drops costs no place, and dropping a connection on purpose gains little.
 */
export const FIRST_SYNC_LOST_FORGIVEN = 3;

/** For this long, a person who was not reached in time keeps the place in the line they had. */
export const FIRST_SYNC_PLACE_KEPT_MS = 2 * 60_000;

/** The place of one first sync, from the start of its build until its answer has gone out. */
export interface FirstSyncPlace {
  /**
   * The answer is built and `bytes` long, `inMemory` of them not in a file: the next one can be built while this one is
   * sent. `cut` drops the connection it goes out on, so the client asks again.
   */
  built(bytes: number, cut: () => void, inMemory?: number): void;
  /**
   * The place is over. `arrived`: the client has its answer, or there was none to give. Otherwise it keeps the turn it
   * had before. Safe to call more than once.
   */
  done(arrived?: boolean): void;
}

interface Waiter {
  readonly userId: string;
  /** When this person first asked for the turn they still wait for. */
  since: number;
  grant(): void;
}

/** A built answer on its way out. */
interface Sending {
  /** When it has had its time. */
  readonly until: number;
  cut(): void;
  /** Frees the place of an answer that won't arrive, without admitting anyone. */
  lose(): void;
}

/**
 * How many large pulls the API answers at once: first syncs (`cursor: null`, #616) and pulls with a cursor that read
 * about as much (#629). One holds a database connection for seconds and memory for its rows, so only
 * `FIRST_SYNC_CONCURRENCY` are built at a time and the others wait. A person has one being built at a time, so one
 * person's tabs and scripts can't take every place.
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
  private memoryBytes = 0;
  /** The people whose answer is being built. */
  private readonly builders = new Set<string>();
  /** How many answers of each person are being built or sent. */
  private readonly answers = new Map<string, number>();
  private readonly waiting: Waiter[] = [];
  /** In the order they were built. */
  private readonly sending = new Set<Sending>();
  /** When each person was last given a place. */
  private readonly turns = new Map<string, number>();
  /** Those who left the line without an answer: since when they had waited, and until when that counts. */
  private readonly left = new Map<string, { since: number; until: number }>();
  /** When the lost answers of each person were forgiven. */
  private readonly forgiven = new Map<string, number[]>();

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
        this.left.set(userId, { since: waiter.since, until: Date.now() + FIRST_SYNC_PLACE_KEPT_MS });
        reject(busy());
      };
      const waiter: Waiter = {
        userId,
        since,
        grant: () => {
          clearTimeout(timer);
          signal.removeEventListener('abort', give);
          this.left.delete(userId);
          // This turn answers their wait: whatever else of theirs is in the line starts over, or one person with
          // several requests would stay ahead of everyone who came after the first of them.
          for (const other of this.waiting) if (other.userId === userId) other.since = Date.now();
          resolve(this.take(userId, waiter.since));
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

  private take(userId: string, since: number): FirstSyncPlace {
    const turnBefore = this.turns.get(userId);
    const turn = Date.now();
    this.turns.set(userId, turn);
    this.building++;
    this.builders.add(userId);
    this.answers.set(userId, (this.answers.get(userId) ?? 0) + 1);
    let building = true;
    let unsent = 0;
    let unsentInMemory = 0;
    let gone = false;
    let sending: Sending | null = null;
    const builtOnce = () => {
      if (!building) return;
      building = false;
      this.building--;
      this.builders.delete(userId);
    };
    const free = (arrived: boolean) => {
      if (gone) return;
      gone = true;
      builtOnce();
      this.unsentBytes -= unsent;
      this.memoryBytes -= unsentInMemory;
      const others = (this.answers.get(userId) ?? 1) - 1;
      if (others > 0) this.answers.set(userId, others);
      else this.answers.delete(userId);
      if (sending) this.sending.delete(sending);
      // A later turn of theirs stands. This one may be forgotten by now: an answer can be on its way for long.
      if (!arrived && (this.turns.get(userId) ?? turn) === turn) this.giveBack(userId, turnBefore, since);
    };
    return {
      built: (bytes, cut, inMemory = 0) => {
        if (gone || !building) return;
        builtOnce();
        unsent = bytes;
        unsentInMemory = inMemory;
        this.unsentBytes += bytes;
        this.memoryBytes += inMemory;
        const allowed = FIRST_SYNC_SEND_GRACE_MS + (bytes / FIRST_SYNC_SEND_FLOOR_BYTES_PER_SECOND) * 1000;
        sending = { until: Date.now() + allowed, cut, lose: () => free(false) };
        this.sending.add(sending);
        this.admit();
      },
      done: (arrived = true) => {
        if (gone) return;
        free(arrived);
        this.admit();
      },
    };
  }

  /** The turn didn't bring an answer: the person stands where they stood, if they haven't had that too often. */
  private giveBack(userId: string, turnBefore: number | undefined, since: number): void {
    const now = Date.now();
    const times = (this.forgiven.get(userId) ?? []).filter((at) => now - at < FIRST_SYNC_TURN_MEMORY_MS);
    if (times.length >= FIRST_SYNC_LOST_FORGIVEN) return;
    this.forgiven.set(userId, [...times, now]);
    if (turnBefore === undefined) this.turns.delete(userId);
    else this.turns.set(userId, turnBefore);
    this.left.set(userId, { since, until: now + FIRST_SYNC_PLACE_KEPT_MS });
    // The client may have asked again before the loss was seen.
    for (const waiter of this.waiting) if (waiter.userId === userId) waiter.since = Math.min(waiter.since, since);
  }

  /** Grants places, passing over a person who has one already. */
  private admit(): void {
    while (this.building < this.config.FIRST_SYNC_CONCURRENCY) {
      const next = this.next();
      if (!next) return;
      // Looked at when somebody asks or a place is freed. One that waits asks again, so no timer is needed.
      if (this.unsentBytes >= FIRST_SYNC_UNSENT_BYTES || this.memoryBytes >= FIRST_SYNC_MEMORY_BYTES) {
        if (!this.cutOneHoldingUp()) return;
        continue;
      }
      this.waiting.splice(this.waiting.indexOf(next), 1);
      next.grant();
    }
  }

  /** Whether the person may have another answer built now. */
  private mayBuild(userId: string): boolean {
    if (this.builders.has(userId)) return false;
    const answers = this.answers.get(userId) ?? 0;
    if (answers === 0) return true;
    return answers < FIRST_SYNC_ANSWERS_PER_PERSON && this.unsentBytes < FIRST_SYNC_UNSENT_BYTES / 2;
  }

  /** Who is next: the longest without a turn, then the longest in the line. */
  private next(): Waiter | undefined {
    const now = Date.now();
    for (const [userId, at] of this.turns) if (now - at >= FIRST_SYNC_TURN_MEMORY_MS) this.turns.delete(userId);
    for (const [userId, { until }] of this.left) if (now >= until) this.left.delete(userId);
    for (const [userId, times] of this.forgiven) {
      if (times.every((at) => now - at >= FIRST_SYNC_TURN_MEMORY_MS)) this.forgiven.delete(userId);
    }
    let next: Waiter | undefined;
    let best: [number, number] = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
    for (const waiter of this.waiting) {
      if (!this.mayBuild(waiter.userId)) continue;
      const since = waiter.since;
      // Long enough in the line, a turn counts for nothing, so nobody waits for ever behind new arrivals.
      const turn = now - since < FIRST_SYNC_BEHIND_MS ? (this.turns.get(waiter.userId) ?? 0) : 0;
      if (turn > best[0] || (turn === best[0] && since >= best[1])) continue;
      next = waiter;
      best = [turn, since];
    }
    return next;
  }

  /** Cuts the oldest answer that has had its time, if there is one. */
  private cutOneHoldingUp(): boolean {
    const now = Date.now();
    for (const { until, cut, lose } of this.sending) {
      if (now < until) continue;
      lose();
      cut();
      return true;
    }
    return false;
  }
}
