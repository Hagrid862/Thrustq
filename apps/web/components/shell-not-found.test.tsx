// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShellNotFound } from './shell-not-found';

const navigation = vi.hoisted(() => ({ params: { workspace: 'acme' } as Record<string, string> }));
vi.mock('next/navigation', () => ({ useParams: () => navigation.params }));

describe('ShellNotFound', () => {
  afterEach(cleanup);

  it('shows Not found in the content card, as the only h1', () => {
    render(<ShellNotFound />);
    // The band names the page as plain text: the card's heading is the one heading.
    expect(screen.getByRole('banner').textContent).toContain('Page not found');
    expect(screen.getByRole('heading', { level: 1, name: 'Not found' })).toBeDefined();
    expect(screen.getByRole('main').textContent).toContain('Not found');
    expect(screen.getAllByRole('heading', { level: 1 }).map((heading) => heading.textContent)).toEqual(['Not found']);
  });

  it('names the document Not found, whatever the route titled it', () => {
    document.title = 'NOPE · Thrustq';
    render(<ShellNotFound />);
    expect(document.title).toBe('Not found');
  });

  it('leads back to My issues of the same workspace', () => {
    render(<ShellNotFound />);
    expect(screen.getByRole('link', { name: 'Go to My issues' }).getAttribute('href')).toBe('/acme/my-issues');
  });

  it('falls back to the start page without a workspace', () => {
    navigation.params = {};
    render(<ShellNotFound />);
    expect(screen.getByRole('link', { name: 'Go to My issues' }).getAttribute('href')).toBe('/');
  });
});
