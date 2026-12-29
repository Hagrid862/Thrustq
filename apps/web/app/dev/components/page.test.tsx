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

  // The first render loads every specimen, which takes a busy CI runner longer than the default 5 seconds.
  it('shows one specimen per file in sections, in file name order', { timeout: 20_000 }, async () => {
    const { container } = render(await ComponentsPage());
    const files = readdirSync(path.join(import.meta.dirname, 'sections'))
      .filter((file) => file.endsWith('.tsx'))
      .sort();
    const sections = [...container.querySelectorAll('[data-specimen]')];
    expect(sections).toHaveLength(files.length);
    expect(sections.map((section) => section.getAttribute('aria-label'))).toContain('Segmented control');
    // The index at the top links to every one of them.
    const index = screen.getByRole('navigation', { name: 'Components' });
    const targets = [...index.querySelectorAll('a')].map((link) => link.getAttribute('href'));
    expect(targets).toEqual(files.map((file) => `#${file.replace(/\.tsx$/, '')}`));
  });

  it('does not exist in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    await expect(ComponentsPage()).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
  });
});
