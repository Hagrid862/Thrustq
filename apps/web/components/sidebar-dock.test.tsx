// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  SIDEBAR_MODE_COOKIE,
  SIDEBAR_WIDTH_COOKIE,
  type SidebarMode,
  saveSidebarMode,
  saveSidebarWidth,
} from '../lib/sidebar-state';
import { setViewportWidth } from '../lib/testing/viewport';
import { AppShell } from './app-shell';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';

function Shell({ mode = 'expanded', width = null }: { mode?: SidebarMode; width?: number | null }) {
  return (
    <AppShell sidebarMode={mode} sidebarWidth={width} sidebar={<a href="/acme/my-issues">My issues</a>}>
      <ShellHeader title="My issues" />
      <ShellContent>List</ShellContent>
    </AppShell>
  );
}

const panel = () => document.getElementById('sidebar-panel') as HTMLElement;
/** `inert` takes the hidden sidebar out of the tab order and the accessibility tree (jsdom only keeps the property). */
const isHidden = () => panel().inert === true;
const handle = () => screen.queryByRole('separator', { name: 'Resize sidebar' });

async function choose(name: RegExp) {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Sidebar' }));
  await user.click(await screen.findByRole('menuitemradio', { name }));
}

describe('SidebarDock', () => {
  beforeEach(() => setViewportWidth(1440));
  afterEach(() => {
    cleanup();
    saveSidebarMode('expanded');
    saveSidebarWidth(null);
  });

  it('is shown at 264 px by default, as the navigation landmark, and not drawn below 1024 px', () => {
    render(<Shell />);
    // The `aside` it is drawn as can't be a navigation: it has no role and no name, and the `nav` is in it.
    expect(screen.getByRole('navigation', { name: 'Sidebar' }).parentElement).toBe(panel());
    expect(panel().getAttribute('role')).toBe('none');
    expect(panel().hasAttribute('aria-label')).toBe(false);
    expect(panel().style.getPropertyValue('--sidebar-width')).toBe('264px');
    expect(panel().className).toContain('max-lg:hidden');
    expect(isHidden()).toBe(false);
  });

  it('hides from the header’s menu, and remembers it', async () => {
    render(<Shell />);
    await choose(/^Hidden/);
    await waitFor(() => expect(isHidden()).toBe(true));
    expect(document.cookie).toContain(`${SIDEBAR_MODE_COOKIE}=1`);
  });

  it('shows icons only from the header’s menu: not hidden, no handle, no width of its own', async () => {
    render(<Shell width={280} />);
    await choose(/^Icons only/);
    await waitFor(() => expect(handle()).toBeNull());
    expect(isHidden()).toBe(false);
    expect(panel().style.getPropertyValue('--sidebar-width')).toBe('');
    expect(document.cookie).toContain(`${SIDEBAR_MODE_COOKIE}=rail`);
  });

  it('renders hidden from the remembered state on the first render', () => {
    render(<Shell mode="hidden" />);
    expect(isHidden()).toBe(true);
  });

  it('toggles with Ctrl \\', async () => {
    render(<Shell />);
    const user = userEvent.setup();
    await user.keyboard('{Control>}\\{/Control}');
    expect(isHidden()).toBe(true);
    await user.keyboard('{Control>}\\{/Control}');
    expect(isHidden()).toBe(false);
    expect(document.cookie).not.toContain(SIDEBAR_MODE_COOKIE);
  });

  it('stays hidden while the pointer is at the edge: it never opens by itself', () => {
    render(<Shell mode="hidden" />);
    fireEvent.pointerEnter(panel());
    fireEvent.pointerMove(panel().parentElement as HTMLElement, { clientX: 1 });
    expect(isHidden()).toBe(true);
  });

  it('uses the remembered width', () => {
    render(<Shell width={280} />);
    expect(panel().style.getPropertyValue('--sidebar-width')).toBe('280px');
  });

  it('is resized with the arrow keys on its handle, between 200 and 320, and remembers it', async () => {
    render(<Shell />);
    const user = userEvent.setup();
    const separator = handle() as HTMLElement;
    expect(separator.getAttribute('aria-valuemin')).toBe('200');
    expect(separator.getAttribute('aria-valuemax')).toBe('320');
    separator.focus();
    await user.keyboard('{ArrowRight}');
    const width = Number(separator.getAttribute('aria-valuenow'));
    expect(width).toBeGreaterThan(264);
    await waitFor(() => expect(document.cookie).toContain(`${SIDEBAR_WIDTH_COOKIE}=${width}`));
    await user.keyboard('{End}');
    expect(separator.getAttribute('aria-valuenow')).toBe('320');
  });
});
