import { describe, expect, it } from 'vitest';
import { nextAttemptAt, WEBHOOK_MAX_ATTEMPTS, WEBHOOK_RETRY_DELAYS_SECONDS } from './webhook-schedule.js';

describe('the retry schedule', () => {
  const start = new Date('2026-12-16T12:00:00.000Z');

  it('has 8 attempts, the first at once, over about 24 hours', () => {
    expect(WEBHOOK_MAX_ATTEMPTS).toBe(8);
    expect(WEBHOOK_RETRY_DELAYS_SECONDS).toHaveLength(WEBHOOK_MAX_ATTEMPTS - 1);
    const total = WEBHOOK_RETRY_DELAYS_SECONDS.reduce((sum, seconds) => sum + seconds, 0);
    expect(total / 3600).toBeGreaterThan(23);
    expect(total / 3600).toBeLessThan(24);
  });

  it('gives the exact time of each attempt from a fixed clock, and none after the last', () => {
    const times: string[] = ['2026-12-16T12:00:00.000Z'];
    let at = start;
    for (let attempt = 1; attempt < WEBHOOK_MAX_ATTEMPTS; attempt++) {
      // Every attempt fails at the moment it is due.
      const next = nextAttemptAt(attempt, at);
      expect(next).not.toBeNull();
      at = next as Date;
      times.push(at.toISOString());
    }
    expect(times).toEqual([
      '2026-12-16T12:00:00.000Z',
      '2026-12-16T12:01:00.000Z', // +1 min
      '2026-12-16T12:06:00.000Z', // +5 min
      '2026-12-16T12:36:00.000Z', // +30 min
      '2026-12-16T14:36:00.000Z', // +2 h
      '2026-12-16T19:36:00.000Z', // +5 h
      '2026-12-17T03:36:00.000Z', // +8 h
      '2026-12-17T11:36:00.000Z', // +8 h
    ]);
    expect(nextAttemptAt(WEBHOOK_MAX_ATTEMPTS, at)).toBeNull();
    expect(nextAttemptAt(0, at)).toBeNull();
  });

  it('counts from the moment the attempt failed, not from when it was due', () => {
    expect(nextAttemptAt(1, new Date('2026-12-16T12:00:07.000Z'))?.toISOString()).toBe('2026-12-16T12:01:07.000Z');
  });
});
