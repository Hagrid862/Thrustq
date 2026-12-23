/**
 * A three-way merge of two texts by paragraph (the text between blank lines), for a description draft that changed
 * while the person was editing it. What `mine` did (changed, removed, added) and what `theirs` added or changed is done;
 * where both changed the same paragraphs, both versions are kept. A paragraph of `mine` is never lost to `theirs`
 * lacking it: `theirs` may never have had it (someone else wrote it since), and that can't be told from a removal, or
 * from a rewrite unless the new paragraph goes on from the old one.
 */

/** A side put `lines` in place of the paragraphs of the base from `start` to before `end`. */
type Change = { start: number; end: number; lines: string[]; mine: boolean };

/** The most paragraphs compared; beyond it the texts are not merged. */
const MAX_PARAGRAPHS = 2000;

const paragraphs = (text: string) => (text === '' ? [] : text.split('\n\n'));

/** What `side` did to `base`, along a longest common subsequence of the two. */
function changesOf(base: string[], side: string[], mine: boolean): Change[] {
  const width = side.length + 1;
  const common = new Uint32Array((base.length + 1) * width);
  const at = (i: number, j: number) => common[i * width + j] as number;
  for (let i = base.length - 1; i >= 0; i--) {
    for (let j = side.length - 1; j >= 0; j--) {
      common[i * width + j] = base[i] === side[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const changes: Change[] = [];
  let open: Change | null = null;
  let i = 0;
  let j = 0;
  while (i < base.length || j < side.length) {
    if (i < base.length && j < side.length && base[i] === side[j]) {
      open = null;
      i++;
      j++;
      continue;
    }
    if (!open) {
      open = { start: i, end: i, lines: [], mine };
      changes.push(open);
    }
    if (j >= side.length || (i < base.length && at(i + 1, j) >= at(i, j + 1))) open.end = ++i;
    else open.lines.push(side[j++] as string);
  }
  return changes;
}

/** The base from `start` to before `end` with one side's changes in it. */
function apply(base: string[], start: number, end: number, changes: Change[]): string[] {
  const lines: string[] = [];
  let from = start;
  for (const change of changes) {
    lines.push(...base.slice(from, change.start), ...change.lines);
    from = change.end;
  }
  lines.push(...base.slice(from, end));
  return lines;
}

/**
 * `mine` and `theirs`, both made from `base`, as one text. `null` when `theirs` keeps none of `base`'s paragraphs: it
 * was not made from it, as far as can be told.
 */
export function mergeParagraphs(base: string, mine: string, theirs: string): string | null {
  const before = paragraphs(base);
  const mineParts = paragraphs(mine);
  const theirParts = paragraphs(theirs);
  if (Math.max(before.length, mineParts.length, theirParts.length) > MAX_PARAGRAPHS) return null;
  if (!before.some((paragraph) => paragraph !== '' && theirParts.includes(paragraph))) return null;

  const changes = [...changesOf(before, theirParts, false), ...changesOf(before, mineParts, true)].sort(
    (a, b) => a.start - b.start || a.end - b.end,
  );
  const merged: string[] = [];
  let done = 0;
  for (let next = 0; next < changes.length; ) {
    const first = changes[next++] as Change;
    let end = first.end;
    const group = [first];
    // Changes of the same paragraphs, or two additions at one place, are decided together.
    for (let change = changes[next]; change; change = changes[++next]) {
      const samePlace = change.start === first.start && change.end === change.start && end === change.start;
      if (change.start >= end && !samePlace) break;
      group.push(change);
      end = Math.max(end, change.end);
    }
    merged.push(...before.slice(done, first.start));
    const side = (ofMine: boolean) => group.filter((change) => change.mine === ofMine);
    const own = side(true);
    const other = side(false);
    const ownLines = apply(before, first.start, end, own);
    const otherLines = apply(before, first.start, end, other);
    if (own.length === 0) {
      // A paragraph `theirs` goes on from is held by it already.
      const kept = before.slice(first.start, end).filter((line) => !theirParts.some((part) => part.startsWith(line)));
      merged.push(...otherLines, ...kept);
    } else if (other.length === 0) merged.push(...ownLines);
    else if (ownLines.join('\n\n') === otherLines.join('\n\n')) merged.push(...ownLines);
    else merged.push(...otherLines, ...ownLines);
    done = end;
  }
  merged.push(...before.slice(done));
  return merged.join('\n\n');
}
