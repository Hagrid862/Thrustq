import { afterEach, describe, expect, it, vi } from 'vitest';
import { ServerBusyException } from '../common/errors.js';
import {
  FIRST_SYNC_PLACE_KEPT_MS,
  FIRST_SYNC_SEND_FLOOR_BYTES_PER_SECOND,
  FIRST_SYNC_SEND_GRACE_MS,
  FIRST_SYNC_TURN_MEMORY_MS,
  FIRST_SYNC_UNSENT_BYTES,
  FirstSyncGate,
  type FirstSyncPlace,
} from './first-sync-gate.js';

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
    at('a').built(1000, vi.fn());
    await settled();
    expect(granted).toEqual(['a', 'b']);
  });

  it('stops building while too much is waiting to be sent', async () => {
    const { granted, enter, at } = queue(gate(1));
    void enter('a');
    void enter('b');
    await settled();
    at('a').built(FIRST_SYNC_UNSENT_BYTES, vi.fn());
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
    at('tab 1').built(10, vi.fn());
    await settled();
    expect(granted).toEqual(['tab 1', 'ana']);
    at('tab 1').done();
    await settled();
    expect(granted).toEqual(['tab 1', 'ana', 'tab 2']);
  });

  const allowed = (bytes: number) => FIRST_SYNC_SEND_GRACE_MS + (bytes / FIRST_SYNC_SEND_FLOOR_BYTES_PER_SECOND) * 1000;

  it('cuts an answer that has had its time, when somebody waits for the room it holds', async () => {
    vi.useFakeTimers();
    const { granted, enter, at } = queue(gate(1));
    void enter('a');
    await vi.advanceTimersByTimeAsync(0);
    const cut = vi.fn();
    at('a').built(FIRST_SYNC_UNSENT_BYTES, cut);

    await vi.advanceTimersByTimeAsync(allowed(FIRST_SYNC_UNSENT_BYTES) - 1);
    const early = expect(enter('b')).rejects.toBeInstanceOf(ServerBusyException);
    await vi.advanceTimersByTimeAsync(0);
    expect(cut).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(10_000);
    await early;
    // It asks again, as a client told to does.
    void enter('b');
    await vi.advanceTimersByTimeAsync(0);
    expect(cut).toHaveBeenCalledOnce();
    expect(granted).toEqual(['a', 'b']);
  });

  it('gives a longer answer longer, so a slow line never gets cut', () => {
    // 30 MB, a large workspace compressed, at 125 kB a second.
    const bytes = 30_000_000;
    expect((bytes / 125_000) * 1000).toBeLessThan(allowed(bytes) / 4);
    expect(allowed(2 * bytes)).toBeGreaterThan(allowed(bytes));
  });

  it('leaves an answer that has had its time alone while nobody waits for the room', async () => {
    vi.useFakeTimers();
    const { enter, at } = queue(gate(1));
    void enter('a', 'nora');
    await vi.advanceTimersByTimeAsync(0);
    const cut = vi.fn();
    at('a').built(FIRST_SYNC_UNSENT_BYTES, cut);
    await vi.advanceTimersByTimeAsync(allowed(FIRST_SYNC_UNSENT_BYTES));
    // The same person's next one waits for this one whatever is cut.
    const left = expect(enter('tab 2', 'nora')).rejects.toBeInstanceOf(ServerBusyException);
    await vi.advanceTimersByTimeAsync(10_000);
    await left;
    expect(cut).not.toHaveBeenCalled();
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

  it('gives the next turn to a person who has had none, however early the others asked again', async () => {
    vi.useFakeTimers();
    const { granted, enter, at } = queue(gate(1));
    void enter('ana 1', 'ana');
    void enter('ben 1', 'ben');
    await vi.advanceTimersByTimeAsync(1000);
    at('ana 1').done();
    await vi.advanceTimersByTimeAsync(1000);
    void enter('ana 2', 'ana');
    await vi.advanceTimersByTimeAsync(1000);
    void enter('nora');
    await vi.advanceTimersByTimeAsync(0);
    at('ben 1').done();
    await vi.advanceTimersByTimeAsync(0);
    expect(granted).toEqual(['ana 1', 'ben 1', 'nora']);
    at('nora').done();
    await vi.advanceTimersByTimeAsync(0);
    expect(granted).toEqual(['ana 1', 'ben 1', 'nora', 'ana 2']);
  });

  it('among those who had a turn, takes the one who had it longest ago, and forgets it in time', async () => {
    vi.useFakeTimers();
    const { granted, enter, at } = queue(gate(1));
    for (const person of ['ana', 'ben']) {
      void enter(person);
      await vi.advanceTimersByTimeAsync(1000);
      at(person).done();
    }
    void enter('holder');
    void enter('ben again', 'ben');
    void enter('ana again', 'ana');
    await vi.advanceTimersByTimeAsync(0);
    at('holder').done();
    await vi.advanceTimersByTimeAsync(0);
    expect(granted.at(-1)).toBe('ana again');

    // Long enough later, a turn counts for nothing: the order is that of arrival again.
    at('ana again').done();
    await vi.advanceTimersByTimeAsync(0);
    at('ben again').done();
    await vi.advanceTimersByTimeAsync(FIRST_SYNC_TURN_MEMORY_MS);
    void enter('holder 2');
    void enter('ana 3', 'ana');
    void enter('nora');
    await vi.advanceTimersByTimeAsync(0);
    at('holder 2').done();
    await vi.advanceTimersByTimeAsync(0);
    expect(granted.at(-1)).toBe('ana 3');
  });

  it('keeps the place in the line of one that was told to come back, for a while', async () => {
    vi.useFakeTimers();
    for (const [pause, first] of [
      [5000, 'ana'],
      [FIRST_SYNC_PLACE_KEPT_MS, 'ben'],
    ] as const) {
      const of = gate(1, 15);
      const holder = await of.enter('holder', never);
      const refused = expect(of.enter('ana', never)).rejects.toBeInstanceOf(ServerBusyException);
      await vi.advanceTimersByTimeAsync(15_000);
      await refused;
      await vi.advanceTimersByTimeAsync(pause);
      const { granted, enter } = queue(of);
      // One of the two is never reached, and is told to come back.
      const ask = (name: string) => void enter(name).catch(() => {});
      ask('ben');
      await vi.advanceTimersByTimeAsync(1);
      ask('ana');
      await vi.advanceTimersByTimeAsync(0);
      holder.done();
      await vi.advanceTimersByTimeAsync(0);
      expect(granted).toEqual([first]);
      await vi.advanceTimersByTimeAsync(15_000);
    }
  });

  it('waits as long as it is asked to, and counts who is waiting', async () => {
    vi.useFakeTimers();
    const of = gate(1, 15);
    await of.enter('a', never);
    let refused = false;
    void of.enter('b', never, 60).catch(() => (refused = true));
    await vi.advanceTimersByTimeAsync(59_999);
    expect(refused).toBe(false);
    expect(of.waitingFor('b')).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(refused).toBe(true);
    expect(of.waitingFor('b')).toBe(0);
  });
});
