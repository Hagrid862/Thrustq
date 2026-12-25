import { isSignOutPending } from '../auth/sign-out-state';
import { identityHints, type SyncIdentity } from '../sync/identity-hint';

// The long texts the parser is known to be done with quickly on this device, so the page parses them itself and they
// are formatted in the first draw, after a reload too. Only a hash of each is kept, never its text, and only for the
// person signed in.

const KEY = 'thrustq-quick-markdown';
const MAX_TEXTS = 500;

type Stored = { owner: string; texts: string[] };

/** The person this tab first saw signed in. What it holds may be theirs, so nothing is noted under anyone else. */
let seen: string | undefined;

/** Who may read and write the hashes, or null: nobody for certain, signing out, or someone new in an old tab. */
function owner(): string | null {
  if (typeof window === 'undefined' || isSignOutPending()) return null;
  // The person, whichever of their workspaces (#716).
  const [first, ...others] = identityHints().map((hint) => hint.userId);
  if (first === undefined || others.some((other) => other !== first)) return null;
  seen ??= first;
  return seen === first ? first : null;
}

/** Read every time: another tab may have dropped it since. */
function read(): Stored | null {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Stored> | null;
    return typeof value?.owner === 'string' && Array.isArray(value.texts) ? (value as Stored) : null;
  } catch {
    return null;
  }
}

/** cyrb53: 53 bits, quick on 100,000 characters. A collision only means one long text parsed on the page. */
function hash(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${text.length}:${4294967296 * (2097151 & b) + (a >>> 0)}`;
}

/** Notes who is signed in. Call it when a parse is asked for, so its result is not noted under a later person. */
export function seeReader() {
  owner();
}

export function isQuick(markdown: string): boolean {
  const reader = owner();
  const stored = reader === null ? null : read();
  return stored?.owner === reader && stored !== null && stored.texts.includes(hash(markdown));
}

export function rememberQuick(markdown: string) {
  const reader = owner();
  if (reader === null) return;
  const stored = read();
  const texts = stored?.owner === reader ? stored.texts : [];
  const key = hash(markdown);
  if (texts.includes(key)) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ owner: reader, texts: [...texts, key].slice(-MAX_TEXTS) }));
  } catch {
    // Full or blocked: the worker parses it again another time.
  }
}

/** Drops the hashes, unless their person is one of `keep` (`lib/auth/forget-others.ts`, sign-out). */
export function forgetQuick(keep: readonly SyncIdentity[] = []) {
  if (keep.some((identity) => identity.userId === read()?.owner)) return;
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Blocked: nothing was kept.
  }
}
