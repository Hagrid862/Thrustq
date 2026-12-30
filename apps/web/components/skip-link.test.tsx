// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SkipLink } from './skip-link';

describe('SkipLink', () => {
  afterEach(cleanup);

  it('is hidden until focused and leads to its target', () => {
    render(<SkipLink href="#content" />);
    const link = screen.getByRole('link', { name: 'Skip to content' });
    expect(link.getAttribute('href')).toBe('#content');
    expect(link.classList.contains('fixed')).toBe(true);
    expect(link.classList.contains('relative')).toBe(false);
    expect(link.className).toContain('not-focus:opacity-0');
  });
});
