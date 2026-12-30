// @vitest-environment jsdom
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Markdown } from './markdown';

// Loaded at run time, as in markdown-adf.test.tsx.
const fromCore = (file: string) => pathToFileURL(resolve(process.cwd(), '../../scripts/import-core/src', file)).href;
const { adfToMarkdown } = (await import(/* @vite-ignore */ fromCore('adf.ts'))) as {
  adfToMarkdown: (adf: unknown) => { markdown: string; losses: string[] };
};

// Random paragraphs (#525) through the real `Markdown` component: whatever marks the pieces carry and whatever is next to
// them, the renderer shows the words of the ADF and nothing else, so no `*` or `~` of the converter's own is left over.
// The seed is fixed: every run makes the same paragraphs.

/** mulberry32: a small seeded generator, so a failure is the same on every machine. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = [
  ...['a', 'x', 'Note', '1', '1.', '.', '!', '?', ':', '(b)', '"', ' ', 'c ', ' d', ' e '],
  ...['*', '**', '~', '_', '`', '\\', '[', ']', '<', '&', '#', '-', '|'],
  ...['Done!', 'x.', '.y', 'ł', '€', '😀', 'https://x.test/a_b', 'www.x.test', 'j_d@x.test'],
];
const MARKS = ['strong', 'em', 'strike', 'code', 'link'];

interface Text {
  readonly type: 'text';
  readonly text: string;
  readonly marks: readonly { readonly type: string; readonly attrs?: { readonly href: string } }[];
}

function paragraphOf(random: () => number): Text[] {
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
  return Array.from({ length: 1 + Math.floor(random() * 6) }, () => {
    const text = Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(WORDS)).join('');
    const marks = MARKS.filter((type) => random() < (type === 'code' || type === 'link' ? 0.08 : 0.3));
    return {
      type: 'text' as const,
      text,
      marks: marks.map((type) => (type === 'link' ? { type, attrs: { href: 'https://o.test/' } } : { type })),
    };
  });
}

const EMPHASIS = [
  ['strong', 'strong'],
  ['em', 'em'],
  ['strike', 'del'],
] as const;
/** The characters that are not spaces: the converter leaves the spaces around a mark outside it. */
const solid = (text: string) => text.replace(/\s/g, '');
const collapsed = (text: string) => text.replace(/\s+/g, ' ').trim();

describe('the Jira ADF converter against the renderer, on random paragraphs', () => {
  it('shows the words of every paragraph, with the marks and nothing of the Markdown left over', () => {
    const random = seeded(525);
    const host = document.createElement('div');
    const wrong: unknown[] = [];
    for (let index = 0; index < 4000; index += 1) {
      const content = paragraphOf(random);
      const { markdown, losses } = adfToMarkdown({
        type: 'doc',
        version: 1,
        content: [{ type: 'paragraph', content }],
      });
      host.innerHTML = renderToStaticMarkup(<Markdown>{markdown}</Markdown>);
      const shown = collapsed(host.textContent ?? '');
      const written = collapsed(content.map((piece) => piece.text).join(''));
      if (shown !== written) wrong.push({ written, markdown, shown, content: JSON.stringify(content) });
      // With no emphasis reported as lost, the same characters are bold, italic and struck through as in the ADF.
      if (losses.length > 0) continue;
      for (const [mark, tag] of EMPHASIS) {
        const marked = content.filter((piece) => piece.marks.some((found) => found.type === mark));
        const expected = solid(marked.map((piece) => piece.text).join(''));
        const actual = solid([...host.querySelectorAll(tag)].map((element) => element.textContent).join(''));
        if (actual !== expected) wrong.push({ mark, expected, actual, markdown, content: JSON.stringify(content) });
      }
    }
    expect({ count: wrong.length, first: wrong.slice(0, 8) }).toEqual({ count: 0, first: [] });
  }, 60_000);
});
