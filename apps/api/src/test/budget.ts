import pg from 'pg';
import { vi } from 'vitest';

// Tests only: budgets that hold on a loaded machine, as in the web client (`apps/web/lib/testing/budget.ts`).
//
// A wall-clock budget is held by the fastest of several runs, the one load disturbed least, and stretched by how much
// slower than the reference machine a fixed piece of calibration work runs right now. Code that got slower doesn't slow
// the calibration down, so it still fails. What doesn't depend on the machine (how many queries, how many parameters,
// how many bytes) is asserted exactly instead.

/** The fastest `calibrationWork` in ms where the budgets were set: Apple Silicon, mostly idle. */
const REFERENCE_MS = 25;

/** Allocations and strings, like building and serializing rows, and about as long, so load interrupts both alike. */
function calibrationWork() {
  let length = 0;
  for (let round = 0; round < 160; round++) {
    const items = Array.from({ length: 2_000 }, (_, i) => ({ id: `item-${round}-${i}`, even: i % 2 === 0 }));
    length += items
      .filter((item) => item.even)
      .map((item) => item.id)
      .join(',').length;
  }
  return length;
}

export function timeCalibration(): number {
  const start = performance.now();
  calibrationWork();
  return performance.now() - start;
}

/** The factor to stretch a budget by. Never below 1: a fast machine gets the documented budget. */
export function slowdown(calibrationTimes: readonly number[]): number {
  return Math.max(1, Math.min(...calibrationTimes) / REFERENCE_MS);
}

/** One SQL statement sent to PostgreSQL: the connection, its text, its bind parameters and how many there were. */
export interface SentQuery {
  readonly connection: object;
  readonly text: string;
  readonly values: readonly unknown[];
  readonly parameters: number;
}

/**
 * Records every statement the process sends to PostgreSQL until `stop()`, through any pool (the app's included).
 * `begin`, `commit` and the transaction settings count too.
 */
export function recordQueries(): { readonly queries: readonly SentQuery[]; stop(): void } {
  const queries: SentQuery[] = [];
  const original = pg.Client.prototype.query;
  const spy = vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (this: pg.Client, ...args: unknown[]) {
    const [first, second] = args;
    const config = typeof first === 'object' && first !== null ? (first as { text?: string; values?: unknown[] }) : {};
    const text = typeof first === 'string' ? first : (config.text ?? '');
    const values = Array.isArray(second) ? second : config.values;
    queries.push({ connection: this, text, values: values ?? [], parameters: values?.length ?? 0 });
    return (original as (...a: unknown[]) => unknown).apply(this, args) as ReturnType<typeof original>;
  });
  return { queries, stop: () => spy.mockRestore() };
}
