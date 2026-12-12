/**
 * A line diff for the description conflict's Compare (ADR 0002): what the issue says now against the person's draft.
 * Lines only, in the order of a shared subsequence; the longest common subsequence of what is left after the common
 * start and end are cut off. Descriptions are at most 100 000 characters, so a pathological pair (thousands of lines
 * that all differ) falls back to "all removed, all added" instead of a table of millions of cells.
 */
export type DiffLine = { kind: 'same' | 'removed' | 'added'; text: string };

/** The most cells of the comparison table: 4 million, a few milliseconds and 16 MB. */
const MAX_CELLS = 4_000_000;

/** `removed` lines are only in `current`, `added` lines only in `mine`. */
export function diffLines(current: string, mine: string): DiffLine[] {
  const before = current === '' ? [] : current.split('\n');
  const after = mine === '' ? [] : mine.split('\n');
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore--;
    endAfter--;
  }
  const head = before.slice(0, start).map((text): DiffLine => ({ kind: 'same', text }));
  const tail = before.slice(endBefore).map((text): DiffLine => ({ kind: 'same', text }));
  return [...head, ...middle(before.slice(start, endBefore), after.slice(start, endAfter)), ...tail];
}

function middle(a: string[], b: string[]): DiffLine[] {
  const removed = (text: string): DiffLine => ({ kind: 'removed', text });
  const added = (text: string): DiffLine => ({ kind: 'added', text });
  if (a.length === 0) return b.map(added);
  if (b.length === 0) return a.map(removed);
  if ((a.length + 1) * (b.length + 1) > MAX_CELLS) return [...a.map(removed), ...b.map(added)];

  // `lengths[i][j]`: the longest common subsequence of `a[i..]` and `b[j..]`.
  const width = b.length + 1;
  const lengths = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lengths[i * width + j] =
        a[i] === b[j]
          ? (lengths[(i + 1) * width + j + 1] as number) + 1
          : Math.max(lengths[(i + 1) * width + j] as number, lengths[i * width + j + 1] as number);
    }
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      lines.push({ kind: 'same', text: a[i] as string });
      i++;
      j++;
    } else if ((lengths[(i + 1) * width + j] as number) >= (lengths[i * width + j + 1] as number)) {
      lines.push(removed(a[i] as string));
      i++;
    } else {
      lines.push(added(b[j] as string));
      j++;
    }
  }
  for (; i < a.length; i++) lines.push(removed(a[i] as string));
  for (; j < b.length; j++) lines.push(added(b[j] as string));
  return lines;
}
