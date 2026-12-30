// Syntax highlighting of fenced code (#698), loaded only when a page shows code in a language it knows. A small lexer of
// our own, not a grammar library: it reads the code once, from left to right, and never goes back over more than a fixed
// number of characters, so hostile code costs no more than any other of its length. It colors comments, strings,
// numbers and keywords; in a diff, the added and removed lines.

export type TokenKind = 'comment' | 'string' | 'number' | 'keyword' | 'added' | 'removed';
export type Token = { kind?: TokenKind; text: string };

type Language = {
  keywords?: ReadonlySet<string>;
  /** Keywords are matched whatever their case (SQL). */
  anyCase?: boolean;
  line?: readonly string[];
  block?: readonly (readonly [string, string])[];
  /** Quotes, longest first. A string of one character ends at the end of its line; the others run on. */
  quotes?: readonly string[];
  /** Quotes of one character that may span lines. */
  multiline?: readonly string[];
  /** Markup: strings and keywords only count inside `<…>`. */
  markup?: boolean;
  diff?: boolean;
};

const words = (list: string): ReadonlySet<string> => new Set(list.split(' '));
const slashes = { line: ['//'], block: [['/*', '*/']] } as const;
const doubleAndSingle = ['"', "'"] as const;

const javascript: Language = {
  ...slashes,
  quotes: ['"', "'", '`'],
  multiline: ['`'],
  keywords: words(
    'abstract any as async await boolean break case catch class const continue debugger declare default delete do else enum export extends false finally for from function get if implements import in infer instanceof interface is keyof let namespace never new null number object of private protected public readonly return satisfies set static string super switch symbol this throw true try type typeof undefined unknown var void while with yield',
  ),
};

const languages: Record<string, Language> = {
  javascript,
  json: {
    ...slashes,
    quotes: ['"'],
    keywords: words('true false null'),
  },
  python: {
    line: ['#'],
    quotes: ['"""', "'''", '"', "'"],
    keywords: words(
      'False None True and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return self try while with yield',
    ),
  },
  go: {
    ...slashes,
    quotes: ['"', "'", '`'],
    multiline: ['`'],
    keywords: words(
      'break case chan const continue default defer else fallthrough false for func go goto if import interface map nil package range return select struct switch true type var',
    ),
  },
  rust: {
    ...slashes,
    // No single quote: it starts a lifetime as often as a character.
    quotes: ['"'],
    keywords: words(
      'as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while',
    ),
  },
  c: {
    ...slashes,
    quotes: doubleAndSingle,
    keywords: words(
      'abstract auto bool boolean break byte case catch char class const constexpr continue default delete do double else enum explicit extends extern false final finally float for foreach friend goto if implements import inline instanceof int interface internal long namespace new null nullptr operator override package private protected public readonly record return short signed sizeof static struct super switch template this throw throws true try typedef typename union unsigned using var virtual void volatile while',
    ),
  },
  swift: {
    ...slashes,
    quotes: ['"""', '"'],
    keywords: words(
      'actor any as associatedtype async await break case catch class continue default defer deinit do else enum extension fallthrough false fileprivate final for func fun guard if import in init inout interface internal is let nil null object open operator override package private protocol public repeat return self some static struct super switch this throw throws true try typealias val var when where while',
    ),
  },
  ruby: {
    line: ['#'],
    quotes: doubleAndSingle,
    keywords: words(
      'alias and begin break case class def defined do else elsif end ensure false for if in module next nil not or redo require rescue retry return self super then true undef unless until when while yield',
    ),
  },
  php: {
    line: ['//', '#'],
    block: [['/*', '*/']],
    quotes: doubleAndSingle,
    keywords: words(
      'abstract and array as break case catch class clone const continue declare default do echo else elseif enum extends false final finally fn for foreach function global if implements include instanceof interface match namespace new null or print private protected public readonly require return static switch this throw trait true try use var while xor yield',
    ),
  },
  shell: {
    line: ['#'],
    quotes: doubleAndSingle,
    multiline: doubleAndSingle,
    keywords: words(
      'alias break case cd continue do done echo elif else esac eval exec exit export fi for function if in local readonly return set shift source then trap unset until while',
    ),
  },
  sql: {
    line: ['--'],
    block: [['/*', '*/']],
    quotes: ["'", '"'],
    anyCase: true,
    keywords: words(
      'add all alter and as asc begin between by case cascade check column commit constraint create cross database default delete desc distinct drop else end exists false foreign from full group having if in index inner insert into is join key left like limit not null offset on or order outer primary references returning right rollback select set table then transaction true union unique update using values view when where with',
    ),
  },
  yaml: { line: ['#'], quotes: doubleAndSingle, keywords: words('true false null yes no on off') },
  css: { block: [['/*', '*/']], line: [], quotes: doubleAndSingle },
  markup: { block: [['<!--', '-->']], quotes: doubleAndSingle, markup: true },
  diff: { diff: true },
};

const aliases: Record<string, string> = {
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'javascript',
  tsx: 'javascript',
  typescript: 'javascript',
  json5: 'json',
  jsonc: 'json',
  py: 'python',
  golang: 'go',
  rs: 'rust',
  h: 'c',
  cpp: 'c',
  'c++': 'c',
  cc: 'c',
  cs: 'c',
  csharp: 'c',
  java: 'c',
  kotlin: 'swift',
  kt: 'swift',
  rb: 'ruby',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  console: 'shell',
  dockerfile: 'shell',
  postgres: 'sql',
  postgresql: 'sql',
  mysql: 'sql',
  yml: 'yaml',
  toml: 'yaml',
  scss: 'css',
  less: 'css',
  html: 'markup',
  xml: 'markup',
  svg: 'markup',
  vue: 'markup',
  patch: 'diff',
};

function languageOf(name: string): Language | undefined {
  const lower = name.toLowerCase();
  const key = Object.hasOwn(aliases, lower) ? (aliases[lower] as string) : lower;
  return Object.hasOwn(languages, key) ? languages[key] : undefined;
}

/** How many colored pieces one block gets. Past it the rest is plain, so the page's elements stay few. */
export const MAX_TOKENS = 5_000;

const wordStart = /[A-Za-z_$]/;
/** Sticky and with one repeat each, so a match reads its characters once. */
const word = /[A-Za-z_$][\w$]*/y;
const number = /\d[\w.]*/y;

function diffTokens(code: string): Token[] {
  const tokens: Token[] = [];
  let plain = '';
  for (const text of code.split(/(?<=\n)/)) {
    const kind = text.startsWith('+') ? 'added' : text.startsWith('-') ? 'removed' : undefined;
    if (kind && tokens.length < MAX_TOKENS) {
      if (plain) tokens.push({ text: plain });
      plain = '';
      tokens.push({ kind, text });
    } else plain += text;
  }
  if (plain) tokens.push({ text: plain });
  return tokens;
}

/**
 * The code in colored pieces that add up to it, or `null` for a language it doesn't know: `language` is the word after
 * the fence.
 */
export function highlight(code: string, language: string): Token[] | null {
  const rules = languageOf(language);
  if (!rules) return null;
  if (rules.diff) return diffTokens(code);

  const tokens: Token[] = [];
  /** Where the plain text not yet pushed starts. */
  let plain = 0;
  let i = 0;
  /** In markup, whether `i` is between `<` and `>`. */
  let inTag = false;
  const push = (kind: TokenKind, end: number) => {
    if (i > plain) tokens.push({ text: code.slice(plain, i) });
    tokens.push({ kind, text: code.slice(i, end) });
    i = plain = end;
  };
  const after = (needle: string, from: number) => {
    const at = code.indexOf(needle, from);
    return at === -1 ? code.length : at + needle.length;
  };
  /** The end of the string that `quote` opens at `i`. */
  const stringEnd = (quote: string) => {
    const spans = quote.length > 1 || rules.multiline?.includes(quote) === true;
    let at = i + quote.length;
    for (; at < code.length; at++) {
      if (code[at] === '\\') at++;
      else if (code.startsWith(quote, at)) return at + quote.length;
      else if (!spans && code[at] === '\n') return at;
    }
    return code.length;
  };

  while (i < code.length && tokens.length < MAX_TOKENS) {
    const char = code[i] as string;
    const block = rules.block?.find(([open]) => code.startsWith(open, i));
    if (block) {
      push('comment', after(block[1], i + block[0].length));
      continue;
    }
    // A `#` or `//` inside a word or an address is not a comment.
    const line = rules.line?.find((open) => code.startsWith(open, i));
    if (line && (i === 0 || /[\s;({[,]/.test(code[i - 1] as string))) {
      const end = code.indexOf('\n', i);
      push('comment', end === -1 ? code.length : end);
      continue;
    }
    if (rules.markup) {
      if (char === '<') {
        inTag = true;
        i++;
        if (code[i] === '/' || code[i] === '!') i++;
        word.lastIndex = i;
        if (word.test(code)) push('keyword', word.lastIndex);
        continue;
      }
      if (char === '>') inTag = false;
      if (!inTag) {
        i++;
        continue;
      }
    }
    const quote = rules.quotes?.find((open) => code.startsWith(open, i));
    if (quote) {
      push('string', stringEnd(quote));
      continue;
    }
    if (wordStart.test(char)) {
      word.lastIndex = i;
      word.test(code);
      const end = word.lastIndex;
      const text = code.slice(i, end);
      if (rules.keywords?.has(rules.anyCase ? text.toLowerCase() : text)) push('keyword', end);
      else i = end;
      continue;
    }
    if (char >= '0' && char <= '9') {
      number.lastIndex = i;
      number.test(code);
      push('number', number.lastIndex);
      continue;
    }
    i++;
  }
  if (plain < code.length) tokens.push({ text: code.slice(plain) });
  return tokens;
}
