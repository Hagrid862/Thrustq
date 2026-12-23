// The long texts the parser is known to be done with quickly on this device, so the page parses them itself and they
// are formatted in the first draw, after a reload too. Only a hash of each is kept, never its text.

const KEY = 'thrustq-quick-markdown';
const MAX_TEXTS = 500;

let known: Set<string> | undefined;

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

function texts(): Set<string> {
  if (known) return known;
  known = new Set();
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (Array.isArray(stored)) for (const entry of stored) known.add(String(entry));
  } catch {
    // Storage blocked or not ours: nothing is known.
  }
  return known;
}

export const isQuick = (markdown: string): boolean => typeof window !== 'undefined' && texts().has(hash(markdown));

export function rememberQuick(markdown: string) {
  const all = texts();
  const key = hash(markdown);
  if (all.has(key)) return;
  all.add(key);
  for (const oldest of all) {
    if (all.size <= MAX_TEXTS) break;
    all.delete(oldest);
  }
  try {
    localStorage.setItem(KEY, JSON.stringify([...all]));
  } catch {
    // Full or blocked: known until the page is closed.
  }
}

/** Sign-out calls it (`lib/offline/register.ts`). */
export function forgetQuick() {
  known = undefined;
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Blocked: nothing was kept.
  }
}
