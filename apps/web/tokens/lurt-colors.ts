import { readFileSync } from 'node:fs';
import path from 'node:path';
import dark from './dark.json';
import light from './light.json';
import { listTokens } from './list';

// For the tests: the neutral and danger colors are Lurt's variables: `var(--lurt-text)`, read from its own stylesheet.
// The accent is ours (tokens/{dark,light}.json); app/globals.css gives it to Lurt.
const lurtCss = readFileSync(
  path.join(import.meta.dirname, '../node_modules/@lurtia/lurt/dist/styles/tokens.css'),
  'utf8',
);

function lurtVariables(selector: string): Map<string, string> {
  const start = lurtCss.indexOf(`\n${selector} {`);
  if (start < 0) throw new Error(`Lurt has no ${selector} block`);
  const block = lurtCss.slice(start, lurtCss.indexOf('\n}', start));
  return new Map([...block.matchAll(/(--lurt-[\w-]+):\s*([^;]+);/g)].map(([, name = '', value = '']) => [name, value]));
}

/** `var(--a, var(--b, #fff))`: the first variable that is set, or the color at the end. */
function resolve(value: string, variables: Map<string, string>): string | undefined {
  const reference = /^var\((--[\w-]+)(?:,\s*(.+))?\)$/.exec(value);
  if (!reference) return value;
  const [, name = '', fallback] = reference;
  const own = variables.get(name);
  const found = own === undefined ? undefined : resolve(own, variables);
  // `--lurt-from-*` are mixes of a color the app may set (`--lurt-primary-color`). We set none, so they are unset.
  if (found !== undefined && !found.startsWith('color-mix')) return found;
  return fallback === undefined ? undefined : resolve(fallback, variables);
}

const colors = (tokens: typeof light, selector: string) => {
  const variables = lurtVariables(selector);
  return new Map(listTokens(tokens).map((token) => [token.figmaName, resolve(token.value, variables)]));
};

/** Every color of tokens/{dark,light}.json by its Figma name, as a hex value. */
export const tokenColors = {
  dark: colors(dark, ".dark,\n[data-theme='dark']"),
  light: colors(light, ":root,\n.light,\n[data-theme='light']"),
};
