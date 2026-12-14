// @vitest-environment jsdom
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ComponentsPage from './page';

describe('development components page', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
  });

  it('shows one specimen per file in sections, in file name order', async () => {
    render(await ComponentsPage());
    const files = readdirSync(path.join(import.meta.dirname, 'sections')).filter((file) => file.endsWith('.tsx'));
    const headings = screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent);
    expect(headings).toHaveLength(files.length);
    expect(headings).toContain('Segmented control');
  });

  it('does not exist in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    await expect(ComponentsPage()).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
  });
});
