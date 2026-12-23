import type { Root } from 'mdast';
import { parseMarkdown, treeCost } from './parse';
import { isQuick, rememberQuick, seeReader } from './quick';
import { createWorkers, hasWorkers } from './workers';

// Where the trees of the texts on the page come from, so that no text holds up the page for long. A short text is parsed
// at once, and so is a long one the parser is known to be quick with (`quick.ts`). Any other goes to a web worker with a
// time limit (`workers.ts`), the shortest first, and is shown as it was typed when the parser doesn't finish in time.
// A tree is kept, so a text the page has seen is drawn at once the next time.

/** A tree, or null for a text that is shown as it was typed. */
export type Tree = Root | null;

/** The longest text the page parses without knowing it. The parser is done with any of them in a fraction of a second. */
export const SYNC_LENGTH = 2_000;
/** A text the parser finished within this time is one the page parses itself from then on. */
export const QUICK_MS = 200;
/** The longest text the page parses itself when the worker can't be loaded: seconds at the very worst. */
export const FALLBACK_LENGTH = 20_000;
/** What the page parses (in ms) and draws (`treeCost`) in one go. What is over that comes in the turns after. */
const SYNC_BUDGET_MS = 100;
export const DRAW_BUDGET = 10_000;
/** When a worker that couldn't be loaded is tried again, besides when the connection returns. */
export const RETRY_AFTER_MS: readonly number[] = [1_000, 5_000, 30_000];

/** The trees kept, by their text: the most recently used, up to this many characters of text and this many texts. */
const KEPT_CHARS = 1_000_000;
const KEPT_TEXTS = 500;

const kept = new Map<string, Tree>();
let keptChars = 0;

function keep(markdown: string, tree: Tree) {
  if (!kept.has(markdown)) keptChars += markdown.length;
  kept.delete(markdown);
  kept.set(markdown, tree);
  for (const text of kept.keys()) {
    if (kept.size === 1 || (keptChars <= KEPT_CHARS && kept.size <= KEPT_TEXTS)) return;
    kept.delete(text);
    keptChars -= text.length;
  }
}

/** Parses on the page, keeps the tree and notes a long text that was quick. */
function parseHere(markdown: string): { tree: Tree; ms: number } {
  const start = performance.now();
  const tree = parseMarkdown(markdown);
  const ms = performance.now() - start;
  keep(markdown, tree);
  if (markdown.length > SYNC_LENGTH && ms <= QUICK_MS) rememberQuick(markdown);
  return { tree, ms };
}

const used = { ms: 0, cost: 0 };

function use(ms: number, cost: number) {
  if (!hasWorkers()) return;
  if (used.ms === 0 && used.cost === 0) setTimeout(() => Object.assign(used, { ms: 0, cost: 0 }));
  used.ms += ms;
  used.cost += cost;
}

/** The tree of the text when the page can have it in this go, or `undefined`: ask `parseLater` then. */
export function treeNow(markdown: string): Tree | undefined {
  let tree = kept.get(markdown);
  if (tree === undefined) {
    if (hasWorkers() && used.ms > SYNC_BUDGET_MS) return undefined;
    if (markdown.length > SYNC_LENGTH && !isQuick(markdown)) return undefined;
    const parsed = parseHere(markdown);
    tree = parsed.tree;
    use(parsed.ms, 0);
  } else {
    // To the end of the order: the oldest goes first.
    keep(markdown, tree);
  }
  // Without workers nothing is put off (the server, a test): a short text is drawn at once.
  if (!hasWorkers()) return tree;
  const cost = treeCost(tree);
  if (used.cost > 0 && used.cost + cost > DRAW_BUDGET) return undefined;
  use(0, cost);
  return tree;
}

type Listener = (tree: Tree) => void;

/** The texts waited for, each with who waits for it. */
const waiting = new Map<string, Set<Listener>>();
/** The ones the page answers itself, a few in each turn. */
const onPage = new Set<string>();
let pageTurn: ReturnType<typeof setTimeout> | undefined;
/** The worker couldn't be loaded, and no retry is due yet. */
let unavailable = false;
let failures = 0;
let retry: ReturnType<typeof setTimeout> | undefined;

function answer(markdown: string, tree: Tree) {
  const listeners = waiting.get(markdown);
  waiting.delete(markdown);
  onPage.delete(markdown);
  for (const listener of listeners ?? []) listener(tree);
}

/** Whether the page may parse the text itself for want of a worker. */
const canParseHere = (markdown: string) => markdown.length <= FALLBACK_LENGTH || isQuick(markdown);

function takeTurn() {
  pageTurn = undefined;
  let ms = 0;
  let cost = 0;
  for (const markdown of onPage) {
    let tree = kept.get(markdown);
    if (tree === undefined) {
      const parsed = parseHere(markdown);
      tree = parsed.tree;
      ms += parsed.ms;
    }
    cost += treeCost(tree);
    answer(markdown, tree);
    if (ms > SYNC_BUDGET_MS || cost >= DRAW_BUDGET) break;
  }
  if (onPage.size > 0) pageTurn = setTimeout(takeTurn);
}

function parseOnPage(markdown: string) {
  onPage.add(markdown);
  if (pageTurn === undefined) pageTurn = setTimeout(takeTurn);
}

const workers = createWorkers({
  next(taken) {
    let shortest: string | undefined;
    if (unavailable) return shortest;
    for (const markdown of waiting.keys()) {
      if (taken.has(markdown) || onPage.has(markdown)) continue;
      if (shortest === undefined || markdown.length < shortest.length) shortest = markdown;
    }
    return shortest;
  },
  done(markdown, tree, ms) {
    failures = 0;
    keep(markdown, tree);
    if (ms !== null && ms <= QUICK_MS && markdown.length > SYNC_LENGTH) rememberQuick(markdown);
    answer(markdown, tree);
  },
  // Offline, or a tab from before a deploy whose files are gone. What the page can parse it does; the rest stays as
  // typed until a worker loads.
  unavailable() {
    unavailable = true;
    for (const markdown of waiting.keys()) if (canParseHere(markdown)) parseOnPage(markdown);
    const wait = RETRY_AFTER_MS[failures++];
    clearTimeout(retry);
    if (wait !== undefined) retry = setTimeout(tryWorkers, wait);
  },
});

function tryWorkers() {
  unavailable = false;
  workers.wake();
}

if (typeof window !== 'undefined') window.addEventListener('online', tryWorkers);

/** Starts a worker when there is none. The renderer calls it early, so the shell worker keeps its code for offline. */
export function startParser() {
  if (!unavailable) workers.prepare();
}

/**
 * Has a worker make the tree of a text that is not shown yet. Only a worker: the page does not parse ahead of need.
 * Returns how to stop waiting.
 */
export function parseAhead(markdown: string): () => void {
  if (!hasWorkers() || unavailable) return () => {};
  return parseLater(markdown, () => {});
}

/** Calls `listener` with the tree in a later turn. Returns how to stop waiting. */
export function parseLater(markdown: string, listener: Listener): () => void {
  seeReader();
  let listeners = waiting.get(markdown);
  if (!listeners) {
    listeners = new Set();
    waiting.set(markdown, listeners);
  }
  listeners.add(listener);
  if (kept.has(markdown)) parseOnPage(markdown);
  else if (!hasWorkers()) {
    if (canParseHere(markdown)) parseOnPage(markdown);
    else answer(markdown, null);
  } else if (!unavailable) workers.wake();
  else if (canParseHere(markdown)) parseOnPage(markdown);
  return () => {
    listeners.delete(listener);
    // A text nobody waits for any more is not parsed, unless a worker has it already.
    if (listeners.size > 0 || waiting.get(markdown) !== listeners || workers.busyWith(markdown)) return;
    waiting.delete(markdown);
    onPage.delete(markdown);
  };
}
