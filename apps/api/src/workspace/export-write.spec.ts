import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeWithBackpressure } from './export-write.js';

class FakeStream extends EventEmitter {
  destroyed = false;
  accepts = true;
  written: string[] = [];
  write(chunk: string) {
    this.written.push(chunk);
    return this.accepts;
  }
}

const asWritable = (stream: FakeStream) => stream as unknown as Parameters<typeof writeWithBackpressure>[0];

describe('writeWithBackpressure', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('resolves at once when the chunk is accepted', async () => {
    const stream = new FakeStream();
    await writeWithBackpressure(asWritable(stream), 1000)('a');
    expect(stream.written).toEqual(['a']);
    expect(stream.listenerCount('drain')).toBe(0);
  });

  it('waits for drain when the buffer is full, then lets go of its listeners and timer', async () => {
    const stream = new FakeStream();
    stream.accepts = false;
    const done = vi.fn();
    const pending = writeWithBackpressure(asWritable(stream), 1000)('a').then(done);
    await vi.advanceTimersByTimeAsync(500);
    expect(done).not.toHaveBeenCalled();
    stream.emit('drain');
    await pending;
    expect(stream.listenerCount('drain') + stream.listenerCount('close')).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('rejects when no drain comes in time: a client that stopped reading', async () => {
    const stream = new FakeStream();
    stream.accepts = false;
    const pending = writeWithBackpressure(asWritable(stream), 1000)('a');
    const result = expect(pending).rejects.toThrow('stopped reading');
    await vi.advanceTimersByTimeAsync(1000);
    await result;
    expect(stream.listenerCount('drain') + stream.listenerCount('close')).toBe(0);
  });

  it('rejects when the connection closes while waiting, and when it is already closed', async () => {
    const stream = new FakeStream();
    stream.accepts = false;
    const waiting = writeWithBackpressure(asWritable(stream), 1000)('a');
    const result = expect(waiting).rejects.toThrow('closed the connection');
    stream.emit('close');
    await result;
    expect(vi.getTimerCount()).toBe(0);
    stream.destroyed = true;
    await expect(writeWithBackpressure(asWritable(stream), 1000)('b')).rejects.toThrow('closed the connection');
    expect(stream.written).toEqual(['a']);
  });
});
