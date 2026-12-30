import { keepFiles } from '../offline/register';
import type { Tree } from './trees';

// The web workers that parse long texts (`parse.worker.ts`). Each has one text at a time, so the page can time it and
// end the worker when a text takes too long.

export type WorkerReply = { ready: true; files: string[] } | { tree: Tree; ms: number };

/** The time a worker has for one text. An ordinary text of the longest length takes well under a second. */
export const PARSE_LIMIT_MS = 5_000;
/** The time the worker's code has to arrive. */
export const LOAD_LIMIT_MS = 30_000;
/** When a text has had a worker this long, another worker takes the texts that wait. */
export const SLOW_MS = 500;
const MAX_WORKERS = 2;

type Lane = {
  worker: Worker;
  ready: boolean;
  text: string | null;
  slow: boolean;
  limit?: ReturnType<typeof setTimeout>;
  slowTimer?: ReturnType<typeof setTimeout>;
};

type Jobs = {
  /** The text to parse next, of those no worker has. */
  next(taken: ReadonlySet<string>): string | undefined;
  /** A tree, and how long the parser took; `ms` is null for a text it didn't finish. */
  done(markdown: string, tree: Tree, ms: number | null): void;
  /** There is no worker and none can be loaded. */
  unavailable(): void;
};

export const hasWorkers = () => typeof window !== 'undefined' && typeof Worker !== 'undefined';

export function createWorkers(jobs: Jobs) {
  const lanes = new Set<Lane>();
  const taken = () => new Set([...lanes].flatMap((lane) => (lane.text === null ? [] : [lane.text])));

  function end(lane: Lane) {
    clearTimeout(lane.limit);
    clearTimeout(lane.slowTimer);
    lane.worker.terminate();
    lanes.delete(lane);
  }

  /** The worker didn't load, or died with a text in hand (out of memory): that text is the one to leave as typed. */
  function failed(lane: Lane) {
    const { ready, text } = lane;
    end(lane);
    if (text !== null) jobs.done(text, null, null);
    else if (!ready) {
      // With another worker at hand, the texts wait for it.
      if (lanes.size === 0) jobs.unavailable();
      return;
    }
    wake();
  }

  function start(): boolean {
    // `window`, so the server's build drops the worker: it would copy the source file out as an asset.
    if (typeof window === 'undefined' || typeof Worker === 'undefined') return false;
    let worker: Worker;
    try {
      worker = new Worker(new URL('./parse.worker.ts', import.meta.url));
    } catch {
      return false;
    }
    const lane: Lane = { worker, ready: false, text: null, slow: false };
    lanes.add(lane);
    lane.limit = setTimeout(() => failed(lane), LOAD_LIMIT_MS);
    worker.onerror = () => failed(lane);
    worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
      clearTimeout(lane.limit);
      if ('tree' in data) {
        const { text } = lane;
        clearTimeout(lane.slowTimer);
        lane.text = null;
        lane.slow = false;
        if (text !== null) jobs.done(text, data.tree, data.ms);
      } else {
        lane.ready = true;
        keepFiles(data.files);
      }
      wake();
    };
    return true;
  }

  function give(lane: Lane, text: string) {
    lane.text = text;
    lane.limit = setTimeout(() => {
      // The parser can't be interrupted: the worker is ended.
      end(lane);
      jobs.done(text, null, null);
      wake();
    }, PARSE_LIMIT_MS);
    lane.slowTimer = setTimeout(() => {
      lane.slow = true;
      wake();
    }, SLOW_MS);
    lane.worker.postMessage(text);
  }

  /** Gives the waiting texts to free workers, and starts a worker when there is none free to wait for. */
  function wake() {
    for (const lane of lanes) {
      if (!lane.ready || lane.text !== null) continue;
      const text = jobs.next(taken());
      if (text === undefined) return;
      give(lane, text);
    }
    if (jobs.next(taken()) === undefined) return;
    // A worker that is loading, or has only just got its text, is soon free.
    if (lanes.size < MAX_WORKERS && [...lanes].every((lane) => lane.slow)) {
      if (!start() && lanes.size === 0) jobs.unavailable();
    }
  }

  return {
    wake,
    /** Has a worker ready before a text needs one. */
    prepare() {
      if (lanes.size === 0) start();
    },
    busyWith: (text: string) => taken().has(text),
  };
}
