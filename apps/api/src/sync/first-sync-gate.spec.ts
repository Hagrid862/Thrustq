import { afterEach, describe, expect, it, vi } from 'vitest';
import { ServerBusyException } from '../common/errors.js';
import {
  FIRST_SYNC_BEHIND_MS,
  FIRST_SYNC_LOST_FORGIVEN,
  FIRST_SYNC_MEMORY_BYTES,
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

  it('builds one answer of a person at a time and lets others pass', async () => {
    const { granted, enter, at } = queue(gate(2));
    void enter('tab 1', 'nora');
    void enter('tab 2', 'nora');
    void enter('ana');
    await settled();
    expect(granted).toEqual(['tab 1', 'ana']);
    at('tab 1').done();
    await settled();
    expect(granted).toEqual(['tab 1', 'ana', 'tab 2']);
  });

  it('builds a second answer of a person while the first is still being sent, but not a third', async () => {
    const { granted, enter, at } = queue(gate(2));
    for (const tab of ['tab 1', 'tab 2', 'tab 3']) void enter(tab, 'nora');
    await settled();
    at('tab 1').built(10, vi.fn());
    await settled();
    expect(granted).toEqual(['tab 1', 'tab 2']);
    at('tab 2').built(10, vi.fn());
    await settled();
    expect(granted).toEqual(['tab 1', 'tab 2']);
    at('tab 1').done();
    await settled();
    expect(granted).toEqual(['tab 1', 'tab 2', 'tab 3']);
  });

  it('builds no second answer of a person while the room for unsent ones is half full', async () => {
    const { granted, enter, at } = queue(gate(2));
    void enter('tab 1', 'nora');
    void enter('tab 2', 'nora');
    await settled();
    at('tab 1').built(FIRST_SYNC_UNSENT_BYTES / 2, vi.fn());
    await settled();
    expect(granted).toEqual(['tab 1']);
  });

  it('stops building while too much is held in memory', async () => {
    const { granted, enter, at } = queue(gate(1));
    void enter('a');
    void enter('b');
    await settled();
    at('a').built(FIRST_SYNC_MEMORY_BYTES, vi.fn(), FIRST_SYNC_MEMORY_BYTES);
    await settled();
    expect(granted).toEqual(['a']);
    at('a').done();
    await settled();
    expect(granted).toEqual(['a', 'b']);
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

  it.each([
    [false, 'ana'],
    [true, 'ben'],
  ])('after an answer that arrived: %s, gives the next turn to %s', async (arrived, first) => {
    vi.useFakeTimers();
    const { granted, enter, at } = queue(gate(1));
    void enter('ana');
    await vi.advanceTimersByTimeAsync(1000);
    void enter('holder');
    await vi.advanceTimersByTimeAsync(0);
    at('ana').done(arrived);
    await vi.advanceTimersByTimeAsync(1000);
    void enter('ben');
    await vi.advanceTimersByTimeAsync(1000);
    void enter('ana again', 'ana');
    await vi.advanceTimersByTimeAsync(0);
    at('holder').done();
    await vi.advanceTimersByTimeAsync(0);
    expect(granted.at(-1)).toBe(first === 'ana' ? 'ana again' : first);
  });

  it('gives the place back to a request that asked again before the loss was seen', async () => {
    vi.useFakeTimers();
    const { granted, enter, at } = queue(gate(1));
    void enter('ana');
    await vi.advanceTimersByTimeAsync(1000);
    at('ana').built(10, vi.fn());
    void enter('holder');
    await vi.advanceTimersByTimeAsync(1000);
    void enter('ben');
    await vi.advanceTimersByTimeAsync(1000);
    void enter('ana again', 'ana');
    await vi.advanceTimersByTimeAsync(0);
    at('ana').done(false);
    at('holder').done();
    await vi.advanceTimersByTimeAsync(0);
    expect(granted.at(-1)).toBe('ana again');
  });

  it('gives a cut answer its place back', async () => {
    vi.useFakeTimers();
    const { granted, enter, at } = queue(gate(1, 1000));
    void enter('ana');
    await vi.advanceTimersByTimeAsync(0);
    const cut = vi.fn();
    at('ana').built(FIRST_SYNC_UNSENT_BYTES, cut);
    await vi.advanceTimersByTimeAsync(allowed(FIRST_SYNC_UNSENT_BYTES));
    // Somebody asks, so the answer that has had its time is cut.
    void enter('holder');
    await vi.advanceTimersByTimeAsync(0);
    expect(cut).toHaveBeenCalledOnce();
    void enter('ben');
    void enter('ana again', 'ana');
    await vi.advanceTimersByTimeAsync(0);
    at('holder').done();
    await vi.advanceTimersByTimeAsync(0);
    expect(granted.at(-1)).toBe('ana again');
  });

  it('forgives only so many answers that did not arrive', async () => {
    vi.useFakeTimers();
    const of = gate(1);
    for (let time = 0; time <= FIRST_SYNC_LOST_FORGIVEN; time++) {
      (await of.enter('ana', never)).done(false);
    }
    const { granted, enter, at } = queue(of);
    void enter('holder');
    void enter('ana again', 'ana');
    void enter('nora');
    await vi.advanceTimersByTimeAsync(0);
    at('holder').done();
    await vi.advanceTimersByTimeAsync(0);
    expect(granted.at(-1)).toBe('nora');
  });

  it('starts the other requests of a person over once one of them has had the turn', async () => {
    vi.useFakeTimers();
    const { granted, enter, at } = queue(gate(1, 2 * (FIRST_SYNC_BEHIND_MS / 1000)));
    void enter('holder');
    void enter('ana 1', 'ana');
    void enter('ana 2', 'ana');
    // Long enough for an earlier turn to stop counting for these two.
    await vi.advanceTimersByTimeAsync(FIRST_SYNC_BEHIND_MS);
    void enter('nora');
    await vi.advanceTimersByTimeAsync(1000);
    at('holder').done();
    await vi.advanceTimersByTimeAsync(0);
    at('ana 1').done();
    await vi.advanceTimersByTimeAsync(0);
    expect(granted).toEqual(['holder', 'ana 1', 'nora']);
  });

  it('puts nobody behind later arrivals for longer than a while, whatever turns they had', async () => {
    vi.useFakeTimers();
    const { granted, enter, at } = queue(gate(1, 2 * (FIRST_SYNC_BEHIND_MS / 1000)));
    void enter('ana');
    await vi.advanceTimersByTimeAsync(1000);
    at('ana').done();
    void enter('holder');
    void enter('ana again', 'ana');
    await vi.advanceTimersByTimeAsync(1000);
    void enter('nora');
    await vi.advanceTimersByTimeAsync(FIRST_SYNC_BEHIND_MS);
    at('holder').done();
    await vi.advanceTimersByTimeAsync(0);
    expect(granted.at(-1)).toBe('ana again');
  });
});
