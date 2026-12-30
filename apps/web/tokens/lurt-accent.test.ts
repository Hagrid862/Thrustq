// The accent is ours: every variable Lurt draws from its own blue is set in app/globals.css.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (file: string) => readFileSync(path.join(import.meta.dirname, file), 'utf8');

const declarations = [
  ...read('../node_modules/@lurtia/lurt/dist/styles/tokens.css').matchAll(/(--lurt-[\w-]+):\s*([^;]+);/g),
].map(([, name = '', value = '']) => ({ name, value }));

// Lurt's `info` is a blue too, so what is drawn from it counts with what is drawn from the primary color.
const derived = new Set(['--lurt-source-primary', '--lurt-source-info']);
let size = 0;
while (size !== derived.size) {
  size = derived.size;
  for (const { name, value } of declarations) {
    if ([...value.matchAll(/var\((--lurt-[\w-]+)/g)].some(([, used = '']) => derived.has(used))) derived.add(name);
  }
}

/** The variables components read: not the steps Lurt computes them from. */
const accented = [...derived].filter((name) => !/^--lurt-(from|source)-/.test(name)).toSorted();

describe('the accent', () => {
  it('is set for every variable Lurt draws from its blue', () => {
    const block = /\n:root:root \{[\s\S]*?\n\}/.exec(read('../app/globals.css'))?.[0] ?? '';
    const set = [...block.matchAll(/(--lurt-[\w-]+):/g)].map(([, name = '']) => name).toSorted();

    expect(accented).toContain('--lurt-accent');
    expect(set).toEqual(accented);
  });
});
