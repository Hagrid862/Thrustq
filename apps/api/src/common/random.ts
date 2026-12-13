// A small seeded random source. The same seed gives the same numbers on every machine, so a failing property test is
// replayed from its seed alone and the seed script (`src/seed`) makes the same workspace every time (mulberry32:
// 32 bits of state, plenty for test data). It lives here, not in `src/test`, because the build leaves `src/test` out.

export interface Random {
  readonly seed: number;
  /** A number in `[0, 1)`. */
  next(): number;
  /** An integer in `[0, maxExclusive)`. */
  int(maxExclusive: number): number;
  /** An integer in `[min, max]`. */
  between(min: number, max: number): number;
  /** True with probability `p`. */
  chance(p: number): boolean;
  /** One of the items. Throws on an empty list: ask `maybePick` when there may be none. */
  pick<T>(items: readonly T[]): T;
  maybePick<T>(items: readonly T[]): T | undefined;
  /** `count` different items (fewer when there are fewer), in random order. */
  sample<T>(items: readonly T[], count: number): T[];
  /** A random subset: each item is kept with probability `p`. */
  subset<T>(items: readonly T[], p: number): T[];
  /** One value by weight. Weights need not add up to anything in particular. */
  weighted<T>(entries: readonly (readonly [weight: number, value: T])[]): T;
  /** `length` lowercase hex digits. */
  hex(length: number): string;
  /** `length` capital letters. */
  letters(length: number): string;
  /** A UUID v7 shaped ID (the shape clients make); unique for all practical purposes. */
  uuid7(): string;
}

export function createRandom(seed: number): Random {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (maxExclusive: number) => Math.floor(next() * maxExclusive);
  const maybePick = <T>(items: readonly T[]): T | undefined =>
    items.length === 0 ? undefined : items[int(items.length)];
  const hex = (length: number) => Array.from({ length }, () => int(16).toString(16)).join('');
  return {
    seed,
    next,
    int,
    between: (min, max) => min + int(max - min + 1),
    chance: (p) => next() < p,
    pick: <T>(items: readonly T[]): T => {
      if (items.length === 0) throw new Error('pick() of an empty list');
      return items[int(items.length)] as T;
    },
    maybePick,
    sample: <T>(items: readonly T[], count: number): T[] => {
      const pool = [...items];
      const taken: T[] = [];
      while (taken.length < count && pool.length > 0) taken.push(...pool.splice(int(pool.length), 1));
      return taken;
    },
    subset: <T>(items: readonly T[], p: number): T[] => items.filter(() => next() < p),
    weighted: <T>(entries: readonly (readonly [number, T])[]): T => {
      const total = entries.reduce((sum, [weight]) => sum + weight, 0);
      let left = next() * total;
      for (const [weight, value] of entries) {
        left -= weight;
        if (left < 0) return value;
      }
      const last = entries.at(-1);
      if (!last) throw new Error('weighted() of no entries');
      return last[1];
    },
    hex,
    letters: (length) => Array.from({ length }, () => String.fromCharCode(65 + int(26))).join(''),
    uuid7: () => `${hex(8)}-${hex(4)}-7${hex(3)}-${'89ab'[int(4)]}${hex(3)}-${hex(12)}`,
  };
}
