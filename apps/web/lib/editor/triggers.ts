// What is being typed that opens a list in the Markdown editor, past `@` (`mention-picker.ts`): `#` an issue, `:` an
// emoji, `/` a command (#698). Worked out from the text and the caret alone, as a mention is. Each look back is over a
// bounded number of characters.

import type { Selection } from '../markdown-editing';

export type TriggerKind = 'mention' | 'issue' | 'emoji' | 'command';

/** A list being asked for: `start` is the offset of its character, `query` the text between it and the caret. */
export type Trigger = { kind: TriggerKind; start: number; query: string };

/** The longest query of any of them. */
const QUERY_MAX = 40;

const patterns: Record<Exclude<TriggerKind, 'mention'>, { char: string; query: RegExp }> = {
  // Not after a space, so `# Heading` is a heading. One that starts with a digit is a number and ends at a space, so
  // "#1 in the list" is prose.
  issue: { char: '#', query: /^(?:\d[^\s#[\]()]{0,39}|[^\s\d#[\]()][^\n\r#[\]()]{0,39})$/ },
  // Two characters at least, so `:)` and a time are left alone.
  emoji: { char: ':', query: /^[A-Za-z0-9_+-]{2,32}$/ },
  command: { char: '/', query: /^(?:[A-Za-z0-9]{1,20}(?: [A-Za-z0-9]{0,20})?)?$/ },
};

/** What may stand right before the character: nothing, white space or an opening bracket or quote. */
const before = /^[\s([{"'“‘]?$/;

/** A line that opens or closes a fenced block. */
const fenceLine = /^ {0,3}(?:```|~~~)/gm;

/** Whether the offset is in code: after an odd number of fence lines, or of backticks on its line. */
export function inCode(text: string, offset: number): boolean {
  if ((text.slice(0, offset).match(fenceLine)?.length ?? 0) % 2 === 1) return true;
  let ticks = 0;
  for (let i = text.lastIndexOf('\n', offset - 1) + 1; i < offset; i++) if (text[i] === '`') ticks++;
  return ticks % 2 === 1;
}

/** The list of one of `kinds` that the caret is in, or `null`: the nearest character wins. */
export function triggerAt(
  text: string,
  { start: caret, end }: Selection,
  kinds: readonly Exclude<TriggerKind, 'mention'>[],
): Trigger | null {
  if (caret !== end) return null;
  const lowest = Math.max(0, caret - QUERY_MAX - 1);
  for (let index = caret - 1; index >= lowest; index--) {
    const char = text[index] ?? '';
    if (char === '\n' || char === '\r') return null;
    const kind = kinds.find((name) => patterns[name].char === char);
    if (!kind || !before.test(index === 0 ? '' : (text[index - 1] ?? ''))) continue;
    const query = text.slice(index + 1, caret);
    if (!patterns[kind].query.test(query) || inCode(text, index)) return null;
    return { kind, start: index, query };
  }
  return null;
}
