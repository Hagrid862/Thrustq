// Reads the DTCG JSON files in this folder, for the development page and the tests.
export type Token = { path: string[]; figmaName: string; cssName: string; value: string };

const collator = new Intl.Collator('en', { numeric: true });

export function listTokens(tree: object, path: string[] = []): Token[] {
  if ('$value' in tree) {
    const [group, ...rest] = path;
    const figmaName = `${group}/${rest.join('-')}`;
    return [{ path, figmaName, cssName: `--${path.join('-')}`, value: String(tree.$value) }];
  }
  return Object.entries(tree)
    .flatMap(([key, child]) => listTokens(child as object, [...path, key]))
    .toSorted((a, b) => collator.compare(a.cssName, b.cssName));
}
