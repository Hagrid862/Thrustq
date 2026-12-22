// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';

// What is kept out of a page's first load (#609, docs/guides/performance.md, "Bundle budget"). A static import of one of
// these again would put it back, and the route budget has room enough to let that pass.
vi.mock('./markdown', () => {
  throw new Error('The Markdown renderer is in a first load that should not have it');
});
vi.mock('./issue-board', () => {
  throw new Error('The board is in a first load that should not have it');
});

describe('first load', () => {
  it('has no Markdown renderer in quick create, which every signed-in page carries', async () => {
    await expect(import('./create-issue-provider')).resolves.toBeDefined();
  });

  it('has no board in the pages that can show one', async () => {
    await expect(import('./project-view')).resolves.toBeDefined();
    await expect(import('./cycle-view')).resolves.toBeDefined();
    await expect(import('./saved-view-page')).resolves.toBeDefined();
  });
});
