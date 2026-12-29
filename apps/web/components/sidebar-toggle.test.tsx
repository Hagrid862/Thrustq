// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type SidebarMode, saveSidebarMode } from '../lib/sidebar-state';
import { setViewportWidth } from '../lib/testing/viewport';
import { SidebarProvider, useSidebar } from './sidebar-provider';
import { SidebarToggle } from './sidebar-toggle';

function State() {
  const sidebar = useSidebar();
  return <output>{`${sidebar?.mode}, drawer ${sidebar?.drawerOpen}`}</output>;
}

function renderToggle(mode: SidebarMode = 'expanded') {
  return render(
    <SidebarProvider initialMode={mode} initialWidth={null}>
      <SidebarToggle />
      <State />
    </SidebarProvider>,
  );
}

describe('SidebarToggle', () => {
  beforeEach(() => setViewportWidth(1440));
  afterEach(() => {
    cleanup();
    saveSidebarMode('expanded');
  });

  it('renders nothing outside the shell', () => {
    const { container } = render(<SidebarToggle />);
    expect(container.innerHTML).toBe('');
  });

  it('has one button per form, each shown at its widths by CSS', () => {
    renderToggle();
    const docked = screen.getByRole('button', { name: 'Sidebar' });
    const overlay = screen.getByRole('button', { name: 'Toggle sidebar' });
    const menu = screen.getByRole('button', { name: 'Menu' });
    expect(docked.className).toContain('max-lg:hidden');
    expect(docked.getAttribute('aria-haspopup')).toBe('menu');
    expect(overlay.className).toContain('max-md:hidden lg:hidden');
    expect(overlay.getAttribute('aria-keyshortcuts')).toBe('Control+\\');
    expect(menu.className).toContain('md:hidden');
    expect(overlay.getAttribute('aria-haspopup')).toBe('dialog');
    expect(menu.getAttribute('aria-haspopup')).toBe('dialog');
  });

  it('offers the three ways to have the docked sidebar, the present one checked', async () => {
    renderToggle('rail');
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Sidebar' }));
    const choices = await screen.findAllByRole('menuitemradio');
    expect(choices.map((choice) => choice.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false']);
    expect(screen.getByRole('menuitemradio', { name: /^Always shown/ })).toBe(choices[0]);
    await user.click(screen.getByRole('menuitemradio', { name: /^Hidden/ }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('hidden, drawer false'));
  });

  it('opens the drawer below 1024 px, with aria-expanded to match', async () => {
    renderToggle();
    const user = userEvent.setup();
    const overlay = screen.getByRole('button', { name: 'Toggle sidebar' });
    expect(overlay.getAttribute('aria-expanded')).toBe('false');
    await user.click(overlay);
    expect(screen.getByRole('status').textContent).toBe('expanded, drawer true');
    expect(overlay.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: 'Menu' }).getAttribute('aria-expanded')).toBe('true');
  });
});
