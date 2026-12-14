import { ServiceUnavailableException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { RateLimitedException } from '../common/errors.js';
import { ReadGate } from './read-gate.js';

describe('the gate of the searches', () => {
  const later = () => {
    let release = () => {};
    const done = new Promise<void>((resolve) => {
      release = resolve;
    });
    return { done, release };
  };

  it('runs at most `max` at a time, in turn, and lets the next in when one ends', async () => {
    const gate = new ReadGate(2, 10);
    let running = 0;
    let most = 0;
    const holds = [later(), later(), later(), later()];
    const results = holds.map((hold, index) =>
      gate.run(async () => {
        running++;
        most = Math.max(most, running);
        await hold.done;
        running--;
        return index;
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(running).toBe(2);
    for (const hold of holds) hold.release();
    expect(await Promise.all(results)).toEqual([0, 1, 2, 3]);
    expect(most).toBe(2);
  });

  it('refuses with 429 when too many wait, and counts a failed run as ended', async () => {
    const gate = new ReadGate(1, 1);
    const hold = later();
    const first = gate.run(() => hold.done);
    const second = gate.run(async () => 'second');
    await expect(gate.run(async () => 'third')).rejects.toBeInstanceOf(RateLimitedException);
    await expect(
      new ReadGate(1, 1).run(async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    hold.release();
    await first;
    expect(await second).toBe('second');
  });

  it('answers 503 for a statement that the database cancelled, also when it is wrapped, and passes other errors', async () => {
    const gate = new ReadGate(1, 1);
    const cancelled = Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' });
    await expect(
      gate.run(async () => {
        throw cancelled;
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(
      gate.run(async () => {
        throw new Error('Failed query', { cause: cancelled });
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    const other = Object.assign(new Error('deadlock'), { code: '40P01' });
    await expect(
      gate.run(async () => {
        throw other;
      }),
    ).rejects.toBe(other);
  });
});
