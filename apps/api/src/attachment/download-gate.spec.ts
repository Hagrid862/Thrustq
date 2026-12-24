import { PassThrough } from 'node:stream';
import type { Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { ServerBusyException } from '../common/errors.js';
import { DOWNLOADS_AT_ONCE, DOWNLOADS_AT_ONCE_PER_PERSON, DownloadGate } from './download-gate.js';

const response = () => new PassThrough() as unknown as Response;
const hold = async (gate: DownloadGate, userId: string, count: number) => {
  const held = Array.from({ length: count }, response);
  for (const one of held) expect(await gate.hold(userId, one)).toBe(true);
  return held;
};

describe('DownloadGate', () => {
  it('makes a person past their share wait until one of their files has gone', async () => {
    const gate = new DownloadGate();
    const [first] = await hold(gate, 'ala', DOWNLOADS_AT_ONCE_PER_PERSON);
    await hold(gate, 'ola', 1);
    let started = false;
    const next = gate.hold('ala', response()).then(() => {
      started = true;
    });
    await new Promise(setImmediate);
    expect(started).toBe(false);
    first?.destroy();
    await next;
    expect(started).toBe(true);
  });

  it('gives the turn back at once when the reader is already gone', async () => {
    const gate = new DownloadGate();
    for (let i = 0; i <= DOWNLOADS_AT_ONCE; i++) {
      const gone = response();
      gone.destroy();
      expect(await gate.hold('ala', gone, 50)).toBe(false);
    }
  });

  it('refuses when no turn comes in time, for the whole process too', async () => {
    const gate = new DownloadGate();
    for (let person = 0; person * DOWNLOADS_AT_ONCE_PER_PERSON < DOWNLOADS_AT_ONCE; person++) {
      await hold(gate, `person ${person}`, DOWNLOADS_AT_ONCE_PER_PERSON);
    }
    await expect(gate.hold('one more', response(), 5)).rejects.toBeInstanceOf(ServerBusyException);
  });

  it('cuts off a reader that takes too long, which frees the turn', async () => {
    const gate = new DownloadGate();
    const slow = response();
    await gate.hold('ala', slow, 5, 5);
    await vi.waitFor(() => expect(slow.destroyed).toBe(true));
    await hold(gate, 'ala', DOWNLOADS_AT_ONCE_PER_PERSON);
  });
});
