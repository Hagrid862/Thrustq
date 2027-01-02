// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { generatedFile, lurtImports, renderLurtCss, usedFiles } from './lurt-css';

describe('lurt.css', () => {
  it('is up to date', async () => {
    expect(await readFile(generatedFile, 'utf8')).toBe(await renderLurtCss());
  });

  it('reads the names a file imports, types aside', () => {
    const source = [
      "import { Button, type FieldSize, Menu as Dropdown } from '@lurtia/lurt';",
      "import type { MenuProps } from '@lurtia/lurt';",
      "export {\n  Toggle,\n} from '@lurtia/lurt';",
      "import { Markdown } from '@lurtia/lurt/markdown';",
    ].join('\n');
    expect([...lurtImports(source)]).toEqual([
      ['@lurtia/lurt', ['Button', 'Menu', 'Toggle']],
      ['@lurtia/lurt/markdown', ['Markdown']],
    ]);
  });

  it.each(["import * as Lurt from '@lurtia/lurt';", "const lurt = await import('@lurtia/lurt');"])(
    'refuses `%s`, which hides what is used',
    (source) => {
      expect(() => lurtImports(source)).toThrow('Import Lurt');
    },
  );

  it('follows a component to what it is made of, and no further', async () => {
    const files = await usedFiles(new Map([['@lurtia/lurt', ['TextField']]]));
    expect(files).toContain('components/forms/text-field/text-field.js');
    expect(files).toContain('components/forms/field/field-frame.js');
    expect(files.filter((file) => /rich-text-editor|carousel|chart/.test(file))).toEqual([]);
  });
});
