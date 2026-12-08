// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setViewportWidth } from '../lib/testing/viewport';
import { AppShell } from './app-shell';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';

function Shell() {
  return (
    <AppShell
      sidebar={
        <nav aria-label="Sidebar">
          <a href="/acme/my-issues">My issues</a>
        </nav>
      }
    >
      <ShellHeader title="My issues" actions={<button type="button">Filter</button>} />
      <ShellContent>
        <button type="button">First row</button>
      </ShellContent>
    </AppShell>
  );
}

describe('AppShell', () => {
  beforeEach(() => setViewportWidth(1440));
  afterEach(cleanup);

  it('has the sidebar, banner and main landmarks', () => {
    render(<Shell />);
    expect(screen.getByRole('navigation', { name: 'Sidebar' })).toBeDefined();
    expect(screen.getByRole('banner')).toBeDefined();
    expect(screen.getByRole('main')).toBeDefined();
    expect(screen.getByRole('heading', { level: 1, name: 'My issues' })).toBeDefined();
  });

  it('starts with the skip link, then goes sidebar, header, content', async () => {
    render(<Shell />);
    const user = userEvent.setup();
    const order: (string | null)[] = [];
    for (let step = 0; step < 8; step += 1) {
      await user.tab();
      order.push(document.activeElement?.getAttribute('aria-label') || document.activeElement?.textContent || null);
    }
    // jsdom applies no CSS: of the three header buttons only one shows at a time (`SidebarToggle`).
    expect(order).toEqual([
      'Skip to content',
      'My issues',
      'Resize sidebar',
      'Toggle sidebar',
      'Toggle sidebar',
      'Menu',
      'Filter',
      'First row',
    ]);
  });

  it('skips to the content card, which takes focus without joining the tab order', () => {
    render(<Shell />);
    const main = screen.getByRole('main');
    const link = screen.getByRole('link', { name: 'Skip to content' });
    expect(link.getAttribute('href')).toBe(`#${main.id}`);
    expect(main.getAttribute('tabindex')).toBe('-1');
  });
});
