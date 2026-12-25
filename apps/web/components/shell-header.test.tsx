// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CommandMenuProvider } from './command-menu-provider';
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

  it('draws the views right after the title and before the actions', () => {
    render(
      <ShellHeader
        title="WEB"
        views={<div role="radiogroup" aria-label="View" />}
        actions={<button type="button">Filter</button>}
      />,
    );
    const heading = screen.getByRole('heading', { level: 1 });
    const views = screen.getByRole('radiogroup', { name: 'View' });
    const filter = screen.getByRole('button', { name: 'Filter' });
    expect(heading.compareDocumentPosition(views) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(views.compareDocumentPosition(filter) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps the pages after the title, and gives them a second line on phones', () => {
    render(
      <ShellHeader
        title="Website"
        pages={<nav aria-label="Project pages" />}
        actions={<button type="button">Filter</button>}
      />,
    );
    const banner = screen.getByRole('banner');
    const heading = screen.getByRole('heading', { level: 1 });
    const pages = screen.getByRole('navigation', { name: 'Project pages' });
    expect(heading.compareDocumentPosition(pages) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // A fixed 48 px header can't hold them: the header grows and wraps instead.
    expect(banner.className).toContain('max-md:flex-wrap');
    expect(banner.className).not.toContain('max-md:h-48');
  });

  it('has the search button before the pages, the order a phone shows them in', () => {
    render(
      <CommandMenuProvider>
        <ShellHeader title="Website" pages={<nav aria-label="Project pages" />} />
      </CommandMenuProvider>,
    );
    const search = screen.getByRole('button', { name: 'Search' });
    const pages = screen.getByRole('navigation', { name: 'Project pages' });
    expect(search.compareDocumentPosition(pages) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('lets actions go to a second line on phones, so the title is not cut short', () => {
    render(<ShellHeader title="My issues" actions={<button type="button">Filter</button>} />);
    const banner = screen.getByRole('banner');
    expect(banner.className).toContain('max-md:flex-wrap');
    expect(banner.className).toContain('max-md:min-h-48');
    expect(banner.className).not.toContain('max-md:h-48');
  });

  it('holds a breadcrumb as the banner, with no h1 (the issue title is the h1)', () => {
    render(<ShellHeader breadcrumb={<nav aria-label="Breadcrumb">Web / Triage</nav>} />);
    expect(screen.getByRole('banner')).toBeDefined();
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toBeDefined();
    expect(screen.queryByRole('heading')).toBeNull();
  });

  it('is 48 high and full bleed on phones', () => {
    render(<ShellHeader title="WEB" />);
    const banner = screen.getByRole('banner');
    expect(banner.className).toContain('max-md:h-48');
    expect(banner.className).toContain('max-md:rounded-none');
  });

  it('is an empty card, not an empty banner, without title or actions', () => {
    const { container } = render(<ShellHeader />);
    expect(screen.queryByRole('banner')).toBeNull();
    expect(screen.queryByRole('heading')).toBeNull();
    expect((container.firstChild as HTMLElement).className).toContain('h-header');
  });
});
