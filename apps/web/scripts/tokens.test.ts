import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { compile } from 'tailwindcss';
import { beforeAll, describe, expect, it } from 'vitest';
import dark from '../tokens/dark.json';
import light from '../tokens/light.json';
import { listTokens } from '../tokens/list';
import { renderTokenFiles } from './tokens';

const root = path.join(import.meta.dirname, '..');
const generated = path.join(root, 'styles/generated');

let files: Record<string, string>;
beforeAll(async () => {
  files = await renderTokenFiles();
});

/** The variable names declared in a piece of CSS. */
const declared = (css: string) => [...css.matchAll(/^\s*--([^:]+):/gm)].map((match) => match[1] as string);

describe('generated files', () => {
  it.each(['tokens.css', 'theme.css'])('%s is up to date (run `pnpm tokens` when this fails)', async (name) => {
    expect(await readFile(path.join(generated, name), 'utf8')).toBe(files[name]);
  });

  it('names variables after the Figma names, with `/` as `-`', () => {
    const css = files['tokens.css'] as string;
    for (const name of declared(css)) expect(name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)+$/);
    for (const line of [
      '--surface-bg: var(--lurt-bg);',
      '--avatar-01: #3B6E8F;',
      '--space-8: 8px;',
      '--size-row: 40px;',
      '--type-body-size: 13px;',
      '--type-body-line-height: 20px;',
      '--type-body-weight: 400;',
      '--type-body-tracking: -0.005em;',
      '--motion-menu-in: 140ms;',
    ]) {
      expect(css).toContain(line);
    }
  });
});

describe('light and dark', () => {
  const names = (tree: object) => listTokens(tree).map((token) => token.cssName);

  it('define the same tokens', () => {
    expect(names(light)).toEqual(names(dark));
  });

  it('follow the system setting, and light overrides every dark color', () => {
    const [darkCss = '', rest = ''] = (files['tokens.css'] as string).split('@media (prefers-color-scheme: light)');
    const [systemCss = '', chosenCss = ''] = rest.split(':root[data-theme="light"]');
    expect(systemCss).toContain(':root:not([data-theme="dark"])');
    expect(declared(systemCss).map((name) => `--${name}`)).toEqual(names(light));
    // A chosen light theme (the theme switch, #699) has the same values as the system's light.
    expect(declared(chosenCss)).toEqual(declared(systemCss));
    expect(declared(darkCss)).toEqual(expect.arrayContaining(declared(systemCss)));
  });

  it('keep the avatar palette the same', () => {
    const fixed = (tree: object) => listTokens(tree).filter((token) => token.cssName.startsWith('--avatar-'));
    expect(fixed(light)).toEqual(fixed(dark));
    expect(fixed(dark)).toHaveLength(17);
  });
});

describe('Tailwind theme', () => {
  const build = async (candidates: string[]) => {
    const require = createRequire(import.meta.url);
    const compiler = await compile(
      `@import "tailwindcss/theme.css" layer(theme);
       @import "./theme.css";
       @import "@lurtia/lurt/theme.css";
       @tailwind utilities;`,
      {
        base: generated,
        loadStylesheet: async (id, base) => {
          const file = id.startsWith('.') ? path.join(base, id) : require.resolve(id);
          return { path: file, base: path.dirname(file), content: await readFile(file, 'utf8') };
        },
      },
    );
    return compiler.build(candidates);
  };

  // The table in docs/design/README.md, "From design to code".
  it.each([
    ['bg-surface-bg', 'background-color: var(--surface-bg);'],
    ['text-text-secondary', 'color: var(--text-secondary);'],
    // The names Lurt has too are the same color.
    ['bg-surface-hover', 'background-color: var(--lurt-surface-hover);'],
    ['bg-surface-raised', 'background-color: var(--lurt-surface-raised);'],
    ['text-accent-text', 'color: var(--lurt-accent-text);'],
    ['p-2', 'padding: calc(var(--lurt-spacing, 0.25rem) * 2);'],
    ['rounded-xl', 'border-radius: var(--lurt-radius, 1.5rem);'],
    ['rounded-control', 'border-radius: var(--lurt-radius-control, 9999px);'],
    ['h-row', 'height: var(--size-row);'],
    ['w-sidebar', 'width: var(--size-sidebar);'],
    ['text-body', 'font-size: var(--type-body-size);'],
    ['text-body', 'letter-spacing: var(--tw-tracking, var(--type-body-tracking));'],
    ['text-issue-title', "font-variation-settings: 'opsz' 32;"],
    ['shadow-soft-4', '--tw-shadow: 0 3px 9.4px 0'],
    ['h-4.5', 'height: calc(var(--lurt-spacing, 0.25rem) * 4.5);'],
  ])('%s sets %s', async (utility, declaration) => {
    expect(await build([utility])).toContain(declaration);
  });

  it('has no values outside the tokens and Lurt’s theme', async () => {
    const css = await build(['bg-red-500', 'text-white', 'rounded-3xl', 'shadow-md', 'text-xl']);
    expect(css).not.toMatch(/\.(bg-red-500|text-white|rounded-3xl|shadow-md|text-xl)\b/);
  });
});
