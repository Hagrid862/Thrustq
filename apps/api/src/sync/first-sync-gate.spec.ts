import { afterEach, describe, expect, it, vi } from 'vitest';
import { ServerBusyException } from '../common/errors.js';
import { FIRST_SYNC_UNSENT_BYTES, FirstSyncGate, type FirstSyncPlace } from './first-sync-gate.js';

const gate = (concurrency: number, waitSeconds = 10) =>
  new FirstSyncGate({ FIRST_SYNC_CONCURRENCY: concurrency, FIRST_SYNC_WAIT_SECONDS: waitSeconds });

const never = new AbortController().signal;

/** The places granted so far, by name, in the order they came. */
function queue(of: FirstSyncGate) {
  const granted: string[] = [];
  const places = new Map<string, FirstSyncPlace>();
  const enter = (name: string, person = name, signal = never) =>
    of.enter(person, signal).then((place) => {
      granted.push(name);
      places.set(name, place);
    });
  const at = (name: string) => places.get(name) as FirstSyncPlace;
  return { granted, enter, at };
}

/** Lets the promise callbacks run. */
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('the first sync gate', () => {
  afterEach(() => vi.useRealTimers());

  it('builds no more than the limit at once, in order of arrival', async () => {
    const { granted, enter, at } = queue(gate(2));
    for (const name of ['a', 'b', 'c', 'd']) void enter(name);
    await settled();
    expect(granted).toEqual(['a', 'b']);

    at('a').done();
    await settled();
    expect(granted).toEqual(['a', 'b', 'c']);
    // A second `done` frees nothing.
    at('a').done();
    await settled();
    expect(granted).toEqual(['a', 'b', 'c']);
  });

  it('builds the next one as soon as an answer is built, while that one is still being sent', async () => {
    const { granted, enter, at } = queue(gate(1));
    void enter('a');
    void enter('b');
    await settled();
    at('a').built(1000);
    await settled();
    expect(granted).toEqual(['a', 'b']);
  });

  it('stops building while too much is waiting to be sent', async () => {
    const { granted, enter, at } = queue(gate(1));
    void enter('a');
    void enter('b');
    await settled();
    at('a').built(FIRST_SYNC_UNSENT_BYTES);
    await settled();
    expect(granted).toEqual(['a']);
    at('a').done();
    await settled();
    expect(granted).toEqual(['a', 'b']);
  });

  it('gives a person one place at a time and lets others pass', async () => {
    const { granted, enter, at } = queue(gate(2));
    void enter('tab 1', 'nora');
    void enter('tab 2', 'nora');
    void enter('ana');
    await settled();
    expect(granted).toEqual(['tab 1', 'ana']);

    // Still being sent: the person's place is taken until it has gone out.
    at('tab 1').built(10);
    await settled();
    expect(granted).toEqual(['tab 1', 'ana']);
    at('tab 1').done();
    await settled();
    expect(granted).toEqual(['tab 1', 'ana', 'tab 2']);
  });

  it('answers busy, with a time to retry, to one that waited too long', async () => {
    vi.useFakeTimers();
    const of = gate(1, 15);
    await of.enter('a', never);
    const late = of.enter('b', never);
    const refused = expect(late).rejects.toMatchObject({ retryAfterSeconds: 5 });
    await vi.advanceTimersByTimeAsync(15_000);
    await refused;
  });

  it('forgets one whose client has gone', async () => {
    const of = gate(1);
    const { granted, enter, at } = queue(of);
    const gone = new AbortController();
    void enter('a');
    const left = expect(enter('b', 'b', gone.signal)).rejects.toBeInstanceOf(ServerBusyException);
    void enter('c');
    await settled();
    gone.abort();
    await left;
    at('a').done();
    await settled();
    expect(granted).toEqual(['a', 'c']);
    await expect(of.enter('d', gone.signal)).rejects.toBeInstanceOf(ServerBusyException);
  });
});
