// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserEnvironment } from './environment';

/** The event streams the environment opened, newest last. */
let streams: FakeEventSource[] = [];

class FakeEventSource extends EventTarget {
  static readonly CLOSED = 2;
  readyState = 1;
  constructor(readonly url: string) {
    super();
    streams.push(this);
  }
  close(): void {
    this.readyState = FakeEventSource.CLOSED;
  }
  send(name: 'ready' | 'changed'): void {
    this.dispatchEvent(new Event(name));
  }
  /** `refused`: an HTTP error, which the browser doesn't reopen. */
  fail({ refused }: { refused: boolean }): void {
    this.readyState = refused ? FakeEventSource.CLOSED : 0;
    this.dispatchEvent(new Event('error'));
  }
}

let hidden = false;
const show = (visible: boolean) => {
  hidden = !visible;
  document.dispatchEvent(new Event('visibilitychange'));
};
const current = () => streams.at(-1) as FakeEventSource;

beforeEach(() => {
  streams = [];
  hidden = false;
  vi.useFakeTimers();
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (hidden ? 'hidden' : 'visible'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('watchServer', () => {
  it('opens one stream for the workspace and says when rows changed, not when it is first ready', () => {
    const changed = vi.fn();
    const stop = browserEnvironment().watchServer('w1', changed);
    expect(streams.map((stream) => stream.url)).toEqual(['/api/live?workspace_id=w1']);
    current().send('ready');
    expect(changed).not.toHaveBeenCalled();
    current().send('changed');
    expect(changed).toHaveBeenCalledTimes(1);
    stop();
    expect(current().readyState).toBe(FakeEventSource.CLOSED);
  });

  it('asks for a pull when a lost connection is back', () => {
    const changed = vi.fn();
    const stop = browserEnvironment().watchServer('w1', changed);
    current().send('ready');
    current().fail({ refused: false });
    current().send('ready');
    expect(changed).toHaveBeenCalledTimes(1);
    expect(streams).toHaveLength(1);
    stop();
  });

  it('closes while the tab is hidden and opens again when it shows', () => {
    const stop = browserEnvironment().watchServer('w1', () => {});
    show(false);
    expect(current().readyState).toBe(FakeEventSource.CLOSED);
    show(true);
    expect(streams).toHaveLength(2);
    show(true);
    expect(streams).toHaveLength(2);
    stop();
    show(false);
    show(true);
    expect(streams).toHaveLength(2);
  });

  it('asks again later for a refused stream, and not once stopped', () => {
    const stop = browserEnvironment().watchServer('w1', () => {});
    current().fail({ refused: true });
    vi.advanceTimersByTime(29_000);
    expect(streams).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    expect(streams).toHaveLength(2);
    current().fail({ refused: true });
    stop();
    vi.advanceTimersByTime(60_000);
    expect(streams).toHaveLength(2);
  });
});
