import { describe, expect, it } from 'vitest';
import { BACKOFF_MAX_MS, backoffDelay } from './backoff';

describe('backoff', () => {
  it('waits 1 s, then doubles up to 60 s', () => {
    const none = () => 0;
    expect([1, 2, 3, 4, 5, 6, 7, 8, 50].map((attempt) => backoffDelay(attempt, none))).toEqual([
      1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000,
    ]);
  });

  it('adds up to 20 % jitter', () => {
    expect(backoffDelay(1, () => 0.5)).toBe(1100);
    expect(backoffDelay(20, () => 0.999)).toBeLessThanOrEqual(BACKOFF_MAX_MS * 1.2);
    expect(backoffDelay(20, () => 0.999)).toBeGreaterThan(BACKOFF_MAX_MS);
  });

  it('waits at least the Retry-After the server sent', () => {
    expect(backoffDelay(1, () => 0, 30_000)).toBe(30_000);
  });
});
