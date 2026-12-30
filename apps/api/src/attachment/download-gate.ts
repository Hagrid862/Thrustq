import { finished } from 'node:stream';
import { Injectable } from '@nestjs/common';
import type { Response } from 'express';
import { ServerBusyException } from '../common/errors.js';

/** Files one API process sends at once, and one person's share of them. Each holds up to a file's bytes in memory. */
export const DOWNLOADS_AT_ONCE = 24;
export const DOWNLOADS_AT_ONCE_PER_PERSON = 6;
/** How long a request waits for its turn. A page asks for all its images together, so they wait rather than fail. */
const WAIT_MS = 15_000;
/** How long one answer may take to be taken: a reader slower than this is cut off and gives its turn back. */
const SEND_MS = 120_000;

interface Waiting {
  userId: string;
  start: () => void;
}

@Injectable()
export class DownloadGate {
  private running = 0;
  private readonly byPerson = new Map<string, number>();
  private readonly waiting = new Set<Waiting>();

  /**
   * Waits for a turn to send a file, and keeps it until the response is done with, however it ends. `false` when the
   * person has already gone. No turn in time is `503`.
   */
  async hold(userId: string, response: Response, waitMs = WAIT_MS, sendMs = SEND_MS): Promise<boolean> {
    await this.turn(userId, waitMs);
    const deadline = setTimeout(() => response.destroy(), sendMs);
    finished(response, () => {
      clearTimeout(deadline);
      this.release(userId);
    });
    return !response.destroyed;
  }

  private free(userId: string): boolean {
    return this.running < DOWNLOADS_AT_ONCE && (this.byPerson.get(userId) ?? 0) < DOWNLOADS_AT_ONCE_PER_PERSON;
  }

  private take(userId: string): void {
    this.running += 1;
    this.byPerson.set(userId, (this.byPerson.get(userId) ?? 0) + 1);
  }

  private turn(userId: string, waitMs: number): Promise<void> {
    if (this.free(userId)) {
      this.take(userId);
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      const entry: Waiting = {
        userId,
        start: () => {
          clearTimeout(timer);
          this.take(userId);
          resolve();
        },
      };
      const timer = setTimeout(() => {
        this.waiting.delete(entry);
        reject(new ServerBusyException(2));
      }, waitMs);
      this.waiting.add(entry);
    });
  }

  private release(userId: string): void {
    this.running -= 1;
    const left = (this.byPerson.get(userId) ?? 1) - 1;
    if (left === 0) this.byPerson.delete(userId);
    else this.byPerson.set(userId, left);
    // In the order they came, passing over those whose person has no turn left.
    for (const entry of this.waiting) {
      if (!this.free(entry.userId)) continue;
      this.waiting.delete(entry);
      entry.start();
    }
  }
}
