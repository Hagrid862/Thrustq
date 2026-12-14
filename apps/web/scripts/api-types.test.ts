import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderApiTypes } from './api-types';

describe('generated API types', () => {
  it('are up to date (run `pnpm api-types` when this fails)', async () => {
    const file = path.join(import.meta.dirname, '../lib/api/generated/schema.ts');
    expect(await readFile(file, 'utf8')).toBe(await renderApiTypes());
  });
});
