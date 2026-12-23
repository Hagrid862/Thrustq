import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnswerSpool, SPOOL_MEMORY_BYTES } from './answer-spool.js';

const read = async (spool: AnswerSpool) => {
  const chunks: Buffer[] = [];
  for await (const chunk of spool) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
};

/** More than fits in memory, in parts of uneven length. */
const parts = () => Array.from({ length: 40 }, (_, index) => randomBytes(1000 + index * 777));

describe('an answer waiting for its reader', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('gives back every byte, in order, of an answer larger than what it keeps in memory', async () => {
    const all = parts();
    expect(Buffer.concat(all).length).toBeGreaterThan(4 * SPOOL_MEMORY_BYTES);
    const spool = new AnswerSpool(vi.fn());
    for (const part of all) spool.append(part);
    spool.finish();
    expect((await read(spool)).equals(Buffer.concat(all))).toBe(true);
  });

  it('gives them as well to a reader that is there while they are written', async () => {
    const all = parts();
    const spool = new AnswerSpool(vi.fn());
    const whole = read(spool);
    for (const part of all) {
      spool.append(part);
      await new Promise((resolve) => setImmediate(resolve));
    }
    spool.finish();
    expect((await whole).equals(Buffer.concat(all))).toBe(true);
  });

  it('leaves no file behind with a name', () => {
    const names = () => readdirSync(tmpdir()).filter((name) => name.startsWith('thrustq-answer-'));
    const spool = new AnswerSpool(vi.fn());
    spool.append(randomBytes(2 * SPOOL_MEMORY_BYTES));
    expect(names()).toEqual([]);
    spool.destroy();
  });

  it('takes nothing more once the reader has gone', async () => {
    const failed = vi.fn();
    const spool = new AnswerSpool(failed);
    spool.append(randomBytes(2 * SPOOL_MEMORY_BYTES));
    const closed = once(spool, 'close');
    spool.destroy();
    spool.append(randomBytes(10));
    spool.finish();
    await closed;
    expect(failed).not.toHaveBeenCalled();
  });

  it('says so, without throwing, when the file cannot be written', () => {
    vi.stubEnv('TMPDIR', '/nonexistent/thrustq');
    const failed = vi.fn();
    const spool = new AnswerSpool(failed);
    spool.append(randomBytes(2 * SPOOL_MEMORY_BYTES));
    expect(failed).toHaveBeenCalledOnce();
    expect(spool.destroyed).toBe(true);
  });
});
