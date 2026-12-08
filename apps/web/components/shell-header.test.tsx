// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ShellHeader } from './shell-header';

describe('ShellHeader', () => {
  afterEach(cleanup);

  it('is the banner with the page title as h1 and its actions', () => {
    render(<ShellHeader title="WEB" actions={<button type="button">Filter</button>} />);
    const banner = screen.getByRole('banner');
    expect(banner.className).toContain('h-header');
    expect(screen.getByRole('heading', { level: 1, name: 'WEB' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Filter' })).toBeDefined();
  });

  it('has no heading without a title', () => {
    render(<ShellHeader />);
    expect(screen.getByRole('banner')).toBeDefined();
    expect(screen.queryByRole('heading')).toBeNull();
  });
});
