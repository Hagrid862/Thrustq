// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SIDEBAR_COLLAPSED_COOKIE, saveSidebarCollapsed, saveSidebarWidth } from '../lib/sidebar-state';
import { setViewportWidth } from '../lib/testing/viewport';
import { AppShell } from './app-shell';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';

function Shell({ collapsed = false, width = null }: { collapsed?: boolean; width?: number | null }) {
  return (
    <AppShell
      sidebarCollapsed={collapsed}
      sidebarWidth={width}
      sidebar={
        <nav aria-label="Sidebar">
          <a href="/acme/my-issues">My issues</a>
        </nav>
      }
    >
      <ShellHeader title="My issues" />
      <ShellContent>List</ShellContent>
    </AppShell>
  );
}

const panel = () => document.getElementById('sidebar-panel') as HTMLElement;
/** `inert` takes the hidden sidebar out of the tab order and the accessibility tree (jsdom only keeps the attribute). */
const isHidden = () => panel().hasAttribute('inert');
const slot = () => panel().parentElement as HTMLElement;
/** The docked form's button; the overlay's and the phone's are hidden by CSS from 1024 px. */
const dockToggle = () => screen.getAllByRole('button', { name: 'Toggle sidebar' })[0] as HTMLElement;

describe('SidebarDock', () => {
  beforeEach(() => setViewportWidth(1440));
  afterEach(() => {
    cleanup();
    saveSidebarCollapsed(false);
    saveSidebarWidth(null);
  });

  it('is open by default at 240 from 1280 px and 220 below, and hidden below 1024 px', () => {
    render(<Shell />);
    expect(slot().className).toContain('w-(--sidebar-width)');
    expect(slot().className).toContain('[--sidebar-width:--spacing(220)] xl:[--sidebar-width:var(--size-sidebar)]');
    expect(slot().className).toContain('max-lg:hidden');
    expect(isHidden()).toBe(false);
    expect(dockToggle().getAttribute('aria-expanded')).toBe('true');
    expect(dockToggle().getAttribute('aria-controls')).toBe('sidebar-panel');
  });

  it('collapses to the 8 px margin with the header button, hides the sidebar and remembers it', async () => {
    render(<Shell />);
    await userEvent.setup().click(dockToggle());
    expect(slot().className).toContain('w-8');
    expect(isHidden()).toBe(true);
    expect(dockToggle().getAttribute('aria-expanded')).toBe('false');
    expect(document.cookie).toContain(`${SIDEBAR_COLLAPSED_COOKIE}=1`);
  });

  it('renders collapsed from the remembered state on the first render', () => {
    render(<Shell collapsed />);
    expect(slot().className).toContain('w-8');
    expect(isHidden()).toBe(true);
    expect(dockToggle().getAttribute('aria-expanded')).toBe('false');
  });

  it('toggles with ⌘\\ and Ctrl \\', async () => {
    render(<Shell />);
    const user = userEvent.setup();
    await user.keyboard('{Meta>}\\{/Meta}');
    expect(isHidden()).toBe(true);
    await user.keyboard('{Control>}\\{/Control}');
    expect(isHidden()).toBe(false);
    expect(document.cookie).not.toContain(SIDEBAR_COLLAPSED_COOKIE);
  });

  it('peeks as a level-3 overlay while the pointer is over the left 8 px, and hides on leave or Esc', async () => {
    render(<Shell collapsed />);
    fireEvent.pointerEnter(slot());
    expect(isHidden()).toBe(false);
    expect(panel().className).toContain('bg-surface-overlay');
    expect(panel().className).toContain('fixed');
    expect(screen.getByRole('link', { name: 'My issues' })).toBeDefined();
    fireEvent.pointerLeave(slot());
    expect(isHidden()).toBe(true);

    fireEvent.pointerEnter(slot());
    await userEvent.setup().keyboard('{Escape}');
    expect(isHidden()).toBe(true);
  });

  it('does not peek while open', () => {
    render(<Shell />);
    fireEvent.pointerEnter(slot());
    expect(panel().className).not.toContain('fixed');
  });

  it('uses the remembered width', () => {
    render(<Shell width={280} />);
    expect(slot().style.getPropertyValue('--sidebar-width')).toBe('280px');
  });
});
