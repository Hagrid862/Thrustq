// GFM's autolink literals (`www.example.com/…`, `https://example.com/…`), for the mention reader (mention.ts): outside
// brackets, such an address runs on over `[`, backticks and the rest until white space, `<` or closing punctuation, so
// a mention written against its end is no link. An e-mail address holds nothing that matters here. This follows
// `micromark-extension-gfm-autolink-literal`, which the web renders with.

const domainStop = /(?!-)[\s\p{P}\p{S}]/u;
const protocol = /https?:\/\//iy;
const trailing = /[!"'),.:;?_~*]/;
const space = /\s/;
const atext = /[+\-._a-zA-Z0-9]/;

/** Where the autolink literal at `at` of one text ends, or -1 when none starts there. */
export function literalReader(text: string): (at: number) => number {
  /** Punctuation before this place is known not to be the end of an address. */
  let notTrailUntil = 0;
  /** The last run of domain characters that was read. */
  let domain = { from: 0, to: 0, underscore: -1, segments: 0 };

  /** Whether the punctuation from `at` is what follows an address and is no part of it. */
  const isTrail = (at: number): boolean => {
    if (at < notTrailUntil) return false;
    let i = at;
    for (; i < text.length; i++) {
      const char = text[i] as string;
      if (char === '<' || space.test(char)) return true;
      if (char === ']') {
        const next = text[i + 1];
        if (next === undefined || next === '(' || next === '[' || space.test(next)) return true;
      } else if (char === '&') {
        let end = i + 1;
        while (/[a-zA-Z]/.test(text[end] ?? '')) end++;
        if (end === i + 1 || text[end] !== ';') break;
        i = end;
      } else if (!trailing.test(char)) {
        break;
      }
    }
    if (i >= text.length) return true;
    notTrailUntil = i;
    return false;
  };

  /** Where the domain from `from` ends, or -1 when it is none: an underscore in one of its last two parts. */
  const domainEnd = (from: number): number => {
    if (from < domain.from || from >= domain.to) {
      let i = from;
      let underscore = -1;
      /** Where the last two parts begin. */
      let segments = from;
      let part = from;
      for (; i < text.length; i++) {
        const char = text[i] as string;
        if (char === '.' || char === '_') {
          if (isTrail(i)) break;
          if (char === '_') underscore = i;
          else {
            segments = part;
            part = i + 1;
          }
        } else if (domainStop.test(char)) {
          break;
        }
      }
      domain = { from, to: i, underscore, segments };
    }
    return domain.to > from && domain.underscore < Math.max(from, domain.segments) ? domain.to : -1;
  };

  const pathEnd = (from: number): number => {
    let parens = 0;
    let i = from;
    for (; i < text.length; i++) {
      const char = text[i] as string;
      if (char === '(') {
        parens++;
      } else if (char === ')' && parens > 0) {
        parens--;
      } else if (trailing.test(char) || char === '&' || char === '<' || char === ']') {
        if (isTrail(i)) break;
      } else if (space.test(char)) {
        break;
      }
    }
    return i;
  };

  /** The end of the e-mail address at `at`, or -1. It comes first where an address could also be one of the others. */
  const emailEnd = (at: number): number => {
    let i = at;
    while (atext.test(text[i] ?? '')) i++;
    if (text[i] !== '@') return -1;
    let data = false;
    let dot = false;
    for (i++; i < text.length; i++) {
      const char = text[i] as string;
      if (char === '.') {
        if (!/[a-zA-Z0-9]/.test(text[i + 1] ?? '')) break;
        dot = true;
      } else if (/[-_a-zA-Z0-9]/.test(char)) data = true;
      else break;
    }
    return data && dot && /[a-zA-Z]/.test(text[i - 1] ?? '') ? i : -1;
  };

  return (at) => {
    const first = text[at];
    const before = text[at - 1];
    // Only at the start of a run of the characters of an address, so each run is read once.
    if (atext.test(first ?? '') && before !== '/' && !atext.test(before ?? '')) {
      const email = emailEnd(at);
      if (email !== -1) return email;
    }
    let from: number;
    if (first === 'h' || first === 'H') {
      protocol.lastIndex = at;
      if (/[a-zA-Z]/.test(before ?? '') || !protocol.test(text)) return -1;
      from = protocol.lastIndex;
      // The domain starts with a letter or a digit, not with punctuation or white space.
      if (/^[\s\p{P}\p{S}\p{Cc}]?$/u.test(text[from] ?? '')) return -1;
    } else if (first === 'w' || first === 'W') {
      if (before !== undefined && !/[(*_[\]~ \t\n]/.test(before)) return -1;
      if (text.slice(at, at + 4).toLowerCase() !== 'www.' || at + 4 >= text.length) return -1;
      from = at;
    } else {
      return -1;
    }
    const end = domainEnd(from);
    return end === -1 ? -1 : pathEnd(end);
  };
}
