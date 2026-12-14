/**
 * Tests only: jsdom has no `matchMedia`. `setViewportWidth` installs one that answers `(min-width: …px)` queries
 * for the given width, and `(pointer: fine | coarse)` for the given main pointer (a mouse by default, `'coarse'` for a
 * touch screen), and tells the listeners when an answer changes, as a window resize would.
 */

export type Pointer = 'fine' | 'coarse';
type Listener = (event: MediaQueryListEvent) => void;

const lists = new Set<{ query: string; listeners: Set<Listener> }>();
let width = 1440;
let pointer: Pointer = 'fine';

function matches(query: string) {
  const min = /\(min-width:\s*(\d+)px\)/.exec(query);
  const max = /\(max-width:\s*(\d+)px\)/.exec(query);
  const wanted = /\(pointer:\s*(fine|coarse)\)/.exec(query);
  return (!min || width >= Number(min[1])) && (!max || width <= Number(max[1])) && (!wanted || pointer === wanted[1]);
}

function matchMedia(query: string): MediaQueryList {
  const entry = { query, listeners: new Set<Listener>() };
  lists.add(entry);
  return {
    media: query,
    get matches() {
      return matches(query);
    },
    onchange: null,
    addEventListener: (_type: string, listener: Listener) => entry.listeners.add(listener),
    removeEventListener: (_type: string, listener: Listener) => entry.listeners.delete(listener),
    addListener: (listener: Listener) => entry.listeners.add(listener),
    removeListener: (listener: Listener) => entry.listeners.delete(listener),
    dispatchEvent: () => true,
  } as unknown as MediaQueryList;
}

/** Sets the window width the fake `matchMedia` answers for, and notifies the queries whose answer changed. */
export function setViewportWidth(next: number, nextPointer: Pointer = 'fine') {
  const before = new Map([...lists].map((entry) => [entry, matches(entry.query)]));
  width = next;
  pointer = nextPointer;
  window.matchMedia = matchMedia;
  for (const entry of lists) {
    const now = matches(entry.query);
    if (before.get(entry) === now) continue;
    for (const listener of entry.listeners) listener({ matches: now, media: entry.query } as MediaQueryListEvent);
  }
}
