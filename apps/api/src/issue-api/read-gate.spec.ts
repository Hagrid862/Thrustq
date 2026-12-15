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
      gate.run(`caller ${index}`, async () => {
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
    const first = gate.run('a', () => hold.done);
    const second = gate.run('b', async () => 'second');
    await expect(gate.run('c', async () => 'third')).rejects.toBeInstanceOf(RateLimitedException);
    await expect(
      new ReadGate(1, 1).run('a', async () => {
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
      gate.run('a', async () => {
        throw cancelled;
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(
      gate.run('a', async () => {
        throw new Error('Failed query', { cause: cancelled });
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    const other = Object.assign(new Error('deadlock'), { code: '40P01' });
    await expect(
      gate.run('a', async () => {
        throw other;
      }),
    ).rejects.toBe(other);
  });

  it('lets one caller hold only its share, so the others still get a turn', async () => {
    const gate = new ReadGate(1, 10, 2, 10_000);
    const hold = later();
    const mine = [gate.run('me', () => hold.done), gate.run('me', async () => 'second')];
    await expect(gate.run('me', async () => 'third')).rejects.toBeInstanceOf(RateLimitedException);
    const yours = gate.run('you', async () => 'yours');
    hold.release();
    await Promise.all(mine);
    expect(await yours).toBe('yours');
  });

  it('refuses a request that has waited too long, and the run that was ahead of it is not harmed', async () => {
    const gate = new ReadGate(1, 10, 3, 20);
    const hold = later();
    const first = gate.run('a', () => hold.done);
    await expect(gate.run('b', async () => 'late')).rejects.toBeInstanceOf(RateLimitedException);
    hold.release();
    await first;
    expect(await gate.run('b', async () => 'after')).toBe('after');
  });
});
