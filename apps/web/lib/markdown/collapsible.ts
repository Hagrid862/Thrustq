// Collapsible sections (#698): `+++ Title` opens one, a line of `+++` closes it, as Linear writes them. The marker is a
// block of one line, like an ATX heading: a micromark construct reads it, and `groupSections` puts what stands between
// an opener and its closer into the section. `packages/shared/src/mention-blocks.ts` reads the same lines, so a mention
// is found where the page shows it. Both passes look at each character a bounded number of times.

import type { Code, Construct, State, TokenizeContext, Tokenizer } from 'micromark-util-types';
import type { Processor } from 'unified';

declare module 'micromark-util-types' {
  interface TokenTypeMap {
    collapsibleFence: 'collapsibleFence';
    collapsibleFenceSequence: 'collapsibleFenceSequence';
    collapsibleFenceTitle: 'collapsibleFenceTitle';
  }
}

const PLUS = 43;
/** micromark's codes: line endings are below -2; a tab is -2, the columns it fills -1. */
const isLineEnd = (code: Code) => code === null || code < -2;
const isSpace = (code: Code) => code === -2 || code === -1 || code === 32;

const tokenizeFence: Tokenizer = function (this: TokenizeContext, effects, ok, nok) {
  let pluses = 0;

  const start: State = (code) => {
    effects.enter('collapsibleFence');
    effects.enter('collapsibleFenceSequence');
    return sequence(code);
  };

  const sequence: State = (code) => {
    if (code === PLUS && pluses < 3) {
      pluses++;
      effects.consume(code);
      return sequence;
    }
    if (pluses !== 3 || !(isSpace(code) || isLineEnd(code))) return nok(code);
    effects.exit('collapsibleFenceSequence');
    return between(code);
  };

  const between: State = (code) => {
    if (isSpace(code)) {
      effects.enter('whitespace');
      return space(code);
    }
    if (isLineEnd(code)) return done(code);
    effects.enter('collapsibleFenceTitle');
    effects.enter('chunkText', { contentType: 'text' });
    return title(code);
  };

  const space: State = (code) => {
    if (isSpace(code)) {
      effects.consume(code);
      return space;
    }
    effects.exit('whitespace');
    return between(code);
  };

  const title: State = (code) => {
    if (isLineEnd(code)) {
      effects.exit('chunkText');
      effects.exit('collapsibleFenceTitle');
      return done(code);
    }
    effects.consume(code);
    return title;
  };

  const done: State = (code) => {
    effects.exit('collapsibleFence');
    return ok(code);
  };

  return start;
};

const fence: Construct = { name: 'collapsibleFence', tokenize: tokenizeFence };

type Node = { type: string; value?: string; children?: Node[]; data?: unknown };

/** The unified plugin: the parser reads a marker line as a `collapsibleFence` node with the title as its content. */
export function remarkCollapsible(this: Processor) {
  const data = this.data() as { micromarkExtensions?: unknown[]; fromMarkdownExtensions?: unknown[] };
  data.micromarkExtensions ??= [];
  data.micromarkExtensions.push({ flow: { [PLUS]: fence } });
  data.fromMarkdownExtensions ??= [];
  data.fromMarkdownExtensions.push({
    enter: {
      collapsibleFence(this: { enter: (node: unknown, token: unknown) => void }, token: unknown) {
        this.enter({ type: 'collapsibleFence', children: [] }, token);
      },
    },
    exit: {
      collapsibleFence(this: { exit: (token: unknown) => void }, token: unknown) {
        this.exit(token);
      },
    },
  });
}

/** A marker with no partner is the text that was typed. */
function asParagraph(marker: Node): Node {
  const title = marker.children ?? [];
  return { type: 'paragraph', children: [{ type: 'text', value: title.length > 0 ? '+++ ' : '+++' }, ...title] };
}

function section([marker, ...body]: Node[]): Node {
  return {
    type: 'collapsible',
    data: { hName: 'details' },
    children: [{ type: 'collapsibleSummary', data: { hName: 'summary' }, children: marker?.children ?? [] }, ...body],
  };
}

/** The blocks of one container with each pair of markers and what is between them made a section. */
export function groupSections<T extends { type: string }>(blocks: T[]): T[] {
  if (!blocks.some((block) => block.type === 'collapsibleFence')) return blocks;
  const out: Node[] = [];
  /** Where the openers not yet closed stand in `out`. */
  const open: number[] = [];
  for (const block of blocks as unknown as Node[]) {
    if (block.type !== 'collapsibleFence') out.push(block);
    else if (block.children && block.children.length > 0) {
      open.push(out.length);
      out.push(block);
    } else {
      const at = open.pop();
      out.push(at === undefined ? asParagraph(block) : section(out.splice(at)));
    }
  }
  for (const at of open) out[at] = asParagraph(out[at] as Node);
  return out as unknown as T[];
}
