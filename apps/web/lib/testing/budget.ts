/**
 * Tests only: wall-clock budgets that hold on a loaded machine. A test times its work several times and keeps the
 * fastest run, which is the one load disturbed least. Between those runs it times a fixed piece of work of its
 * own: when even the fastest of those is slower than the reference, the whole machine is, and the budget grows by
 * the same factor. Code that got slower doesn't slow the calibration down, so it still fails.
 */

/** The fastest `calibrationWork` in ms where the budgets were set: Apple Silicon, mostly idle. */
const REFERENCE_MS = 25;

/** Allocations and strings, like parsing and rendering, and about as long, so load interrupts both alike. */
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

export function timeCalibration() {
  const start = performance.now();
  calibrationWork();
  return performance.now() - start;
}

/** The factor to stretch a budget by. Never below 1: a fast machine gets the documented budget. */
export function slowdown(calibrationTimes: number[]) {
  return Math.max(1, Math.min(...calibrationTimes) / REFERENCE_MS);
}
