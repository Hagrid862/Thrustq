// The emoji of the `:` picker (#698). The list is loaded when someone first types `:` and two letters.

export type Emoji = { emoji: string; name: string; names: readonly string[] };

let loaded: Promise<readonly Emoji[]> | undefined;

export function loadEmoji(): Promise<readonly Emoji[]> {
  loaded ??= import('./emoji-data').then(
    ({ default: data }) =>
      data.split('\n').map((line) => {
        const [emoji = '', ...names] = line.split(' ');
        return { emoji, name: names[0] ?? '', names };
      }),
    (error) => {
      // Offline without the file: the next `:` tries again.
      loaded = undefined;
      throw error;
    },
  );
  return loaded;
}

/** The emoji a query finds, best first: a name that starts with it, then a word of a name, then a name that holds it. */
export function matchEmoji(list: readonly Emoji[], query: string, limit = 8): Emoji[] {
  const needle = query.toLowerCase();
  const ranked: { entry: Emoji; rank: number; length: number }[] = [];
  for (const entry of list) {
    let rank = 4;
    let length = 0;
    for (const name of entry.names) {
      const at = name === needle ? 0 : name.startsWith(needle) ? 1 : name.includes(`_${needle}`) ? 2 : -1;
      const found = at === -1 && name.includes(needle) ? 3 : at;
      if (found !== -1 && found < rank) [rank, length] = [found, name.length];
    }
    if (rank < 4) ranked.push({ entry, rank, length });
  }
  ranked.sort((a, b) => a.rank - b.rank || a.length - b.length);
  return ranked.slice(0, limit).map((found) => found.entry);
}
