import type { Root } from 'mdast';
import { keepFiles } from '../offline/register';
import { parseMarkdown } from './parse';

// Where the trees of the texts on the page come from, so that no text holds up the page for long. A short text is parsed
// at once. A long one is parsed by a worker (`parse.worker.ts`) with a time limit, and is shown as it was typed when
// the parser doesn't finish in time. A tree is kept, so a text the page has seen is drawn at once the next time.

/** A tree, or null for a text that is shown as it was typed. */
export type Tree = Root | null;

export type WorkerReply = { ready: true; files: string[] } | { tree: Tree };

/** The longest text parsed on the page. Whatever it holds, the parser is done with it in a fraction of a second. */
export const SYNC_LENGTH = 2_000;
/** The time the page's own parsing takes in one go; the short texts after that go to the worker too. */
const SYNC_BUDGET_MS = 100;
/** The time the worker has for one text. An ordinary text of the longest length takes well under a second. */
export const PARSE_LIMIT_MS = 5_000;
/** The time the worker's code has to arrive. */
export const LOAD_LIMIT_MS = 30_000;

/** The trees kept, by their text: the most recently used, up to this many characters of text and this many texts. */
const KEPT_CHARS = 1_000_000;
const KEPT_TEXTS = 500;

const kept = new Map<string, Tree>();
let keptChars = 0;

function keep(markdown: string, tree: Tree) {
  if (!kept.has(markdown)) keptChars += markdown.length;
  kept.set(markdown, tree);
  for (const text of kept.keys()) {
    if (kept.size === 1 || (keptChars <= KEPT_CHARS && kept.size <= KEPT_TEXTS)) return;
    kept.delete(text);
    keptChars -= text.length;
  }
}

let spent = 0;

/** The tree of the text when the page has it without waiting, or `undefined`: ask `parseLater` then. */
export function treeNow(markdown: string): Tree | undefined {
  const tree = kept.get(markdown);
  if (tree !== undefined) {
    // To the end of the order: the oldest goes first.
    kept.delete(markdown);
    kept.set(markdown, tree);
    return tree;
  }
  const hasWorker = typeof Worker !== 'undefined';
  if (markdown.length > SYNC_LENGTH || (hasWorker && spent > SYNC_BUDGET_MS)) return undefined;
  const start = performance.now();
  const parsed = parseMarkdown(markdown);
  if (hasWorker) {
    if (spent === 0) setTimeout(() => (spent = 0));
    spent += performance.now() - start;
  }
  keep(markdown, parsed);
  return parsed;
}

type Listener = (tree: Tree) => void;

/** The texts that wait for the worker, in the order they were asked for, each with who waits for it. */
const waiting = new Map<string, Set<Listener>>();
let worker: Worker | null = null;
let ready = false;
/** The text the worker is parsing. */
let current: string | null = null;
let limit: ReturnType<typeof setTimeout> | undefined;

function stop() {
  clearTimeout(limit);
  worker?.terminate();
  worker = null;
  ready = false;
  current = null;
}

function answer(markdown: string, tree: Tree) {
  const listeners = waiting.get(markdown);
  waiting.delete(markdown);
  for (const listener of listeners ?? []) listener(tree);
}

/** The worker is done with its text, or has run out of time for it. */
function finish(tree: Tree) {
  const markdown = current;
  if (markdown === null) return;
  clearTimeout(limit);
  current = null;
  keep(markdown, tree);
  answer(markdown, tree);
  next();
}

/** The worker couldn't be loaded (offline, say): the texts are shown as typed, and the next one asked for tries again. */
function giveUp() {
  stop();
  for (const markdown of [...waiting.keys()]) answer(markdown, null);
}

/** Starts the worker when there is none. The renderer calls it early, so the shell worker keeps its code for offline. */
export function startParser() {
  // `window`, so the server's build drops the worker: it would copy the source file out as an asset.
  if (typeof window === 'undefined' || worker || typeof Worker === 'undefined') return;
  try {
    worker = new Worker(new URL('./parse.worker.ts', import.meta.url));
  } catch {
    return;
  }
  limit = setTimeout(giveUp, LOAD_LIMIT_MS);
  worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
    if ('tree' in data) return finish(data.tree);
    clearTimeout(limit);
    ready = true;
    keepFiles(data.files);
    next();
  };
  worker.onerror = () => {
    if (!ready) return giveUp();
    // It died with a text in hand (out of memory): that text is the one to leave as typed.
    const markdown = current;
    stop();
    if (markdown !== null) {
      keep(markdown, null);
      answer(markdown, null);
    }
    next();
  };
}

function next() {
  if (current !== null) return;
  const markdown = waiting.keys().next().value;
  if (markdown === undefined) return;
  startParser();
  if (!worker) return giveUp();
  if (!ready) return;
  current = markdown;
  limit = setTimeout(() => {
    // The parser can't be interrupted: the worker is ended, and the next text gets a new one.
    stop();
    keep(markdown, null);
    answer(markdown, null);
    next();
  }, PARSE_LIMIT_MS);
  worker.postMessage(markdown);
}

/** Parses the text off the page's thread and calls `listener` with the tree. Returns how to stop waiting. */
export function parseLater(markdown: string, listener: Listener): () => void {
  const tree = kept.get(markdown);
  if (tree !== undefined) {
    listener(tree);
    return () => {};
  }
  let listeners = waiting.get(markdown);
  if (!listeners) {
    listeners = new Set();
    waiting.set(markdown, listeners);
  }
  listeners.add(listener);
  next();
  return () => {
    listeners.delete(listener);
    // A text nobody waits for any more is not parsed, unless the worker has it already.
    if (listeners.size === 0 && current !== markdown && waiting.get(markdown) === listeners) waiting.delete(markdown);
  };
}
