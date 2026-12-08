// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { saveSidebarCollapsed } from '../lib/sidebar-state';
import { setViewportWidth } from '../lib/testing/viewport';
import { SidebarProvider, useSidebar } from './sidebar-provider';
import { SidebarToggle } from './sidebar-toggle';

function State() {
  const sidebar = useSidebar();
  return <output>{`collapsed ${sidebar?.collapsed}, drawer ${sidebar?.drawerOpen}`}</output>;
}

function renderToggle(collapsed = false) {
  return render(
    <SidebarProvider initialCollapsed={collapsed} initialWidth={null}>
      <SidebarToggle />
      <State />
    </SidebarProvider>,
  );
}

describe('SidebarToggle', () => {
  beforeEach(() => setViewportWidth(1440));
  afterEach(() => {
    cleanup();
    saveSidebarCollapsed(false);
  });

  it('renders nothing outside the shell', () => {
    const { container } = render(<SidebarToggle />);
    expect(container.innerHTML).toBe('');
  });

  it('has one button per form, each shown at its widths by CSS', () => {
    renderToggle();
    const [docked, overlay] = screen.getAllByRole('button', { name: 'Toggle sidebar' }) as HTMLElement[];
    const menu = screen.getByRole('button', { name: 'Menu' });
    expect(docked?.className).toContain('max-lg:hidden');
    expect(overlay?.className).toContain('max-md:hidden lg:hidden');
    expect(menu.className).toContain('md:hidden');
    expect(docked?.getAttribute('aria-keyshortcuts')).toBe('Meta+\\ Control+\\');
    expect(overlay?.getAttribute('aria-haspopup')).toBe('dialog');
    expect(menu.getAttribute('aria-haspopup')).toBe('dialog');
  });

  it('collapses the docked sidebar or opens the drawer, with aria-expanded to match', async () => {
    renderToggle(true);
    const user = userEvent.setup();
    const [docked, overlay] = screen.getAllByRole('button', { name: 'Toggle sidebar' }) as HTMLElement[];
    expect(docked?.getAttribute('aria-expanded')).toBe('false');
    await user.click(docked as HTMLElement);
    expect(screen.getByRole('status').textContent).toBe('collapsed false, drawer false');
    expect(docked?.getAttribute('aria-expanded')).toBe('true');

    expect(overlay?.getAttribute('aria-expanded')).toBe('false');
    await user.click(overlay as HTMLElement);
    expect(screen.getByRole('status').textContent).toBe('collapsed false, drawer true');
    expect(overlay?.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: 'Menu' }).getAttribute('aria-expanded')).toBe('true');
  });
});
