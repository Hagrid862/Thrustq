// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { contentId } from './app-shell';
import { ShellContent } from './shell-content';

describe('ShellContent', () => {
  afterEach(cleanup);

  it('is the main landmark the skip link targets', () => {
    render(<ShellContent>Rows</ShellContent>);
    const main = screen.getByRole('main');
    expect(main.id).toBe(contentId);
    expect(main.textContent).toBe('Rows');
    expect(main.className).toContain('overflow-auto');
    // Positioned, or its screen-reader texts stretch the document past the window (#589).
    expect(main.classList.contains('relative')).toBe(true);
  });
});
