// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { setViewportWidth } from '../lib/testing/viewport';
import { AppShell } from './app-shell';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';

function Shell() {
  return (
    <AppShell
      sidebar={
        <nav aria-label="Sidebar">
          <button type="button">Workspace</button>
          <a href="#my-issues">My issues</a>
        </nav>
      }
    >
      <ShellHeader title="My issues" />
      <ShellContent>List</ShellContent>
    </AppShell>
  );
}

/** jsdom applies no CSS, so all three header buttons exist; these are the ones each width shows. */
const tabletToggle = () => screen.getAllByRole('button', { name: 'Toggle sidebar' })[1] as HTMLElement;
const menuButton = () => screen.getByRole('button', { name: 'Menu' });
const drawer = () => screen.queryByRole('dialog', { name: 'Sidebar' });

describe('SidebarDrawer', () => {
  afterEach(cleanup);

  it('opens the 768–1023 px overlay with focus inside, and Esc closes it and returns focus', async () => {
    setViewportWidth(900);
    render(<Shell />);
    const user = userEvent.setup();
    // Held on to: while the overlay is open the rest of the page is hidden from the accessibility tree.
    const toggle = tabletToggle();
    expect(drawer()).toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    await user.click(toggle);
    const dialog = drawer() as HTMLElement;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

    await user.keyboard('{Escape}');
    await waitFor(() => expect(drawer()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(toggle));
  });

  it('traps focus in the phone drawer', async () => {
    setViewportWidth(390);
    render(<Shell />);
    const user = userEvent.setup();
    await user.click(menuButton());
    const dialog = drawer() as HTMLElement;
    expect(within(dialog).getByRole('navigation', { name: 'Sidebar' })).toBeDefined();
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    for (let step = 0; step < 5; step += 1) {
      await user.tab();
      // Base UI's focus guards send focus back in on the next tick.
      await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    }
  });

  it('closes when a link in it is followed', async () => {
    setViewportWidth(390);
    render(<Shell />);
    const user = userEvent.setup();
    await user.click(menuButton());
    await user.click(within(drawer() as HTMLElement).getByRole('link', { name: 'My issues' }));
    await waitFor(() => expect(drawer()).toBeNull());
  });

  it('opens with ⌘\\ below 1024 px, and closes when the window grows past it', async () => {
    setViewportWidth(900);
    render(<Shell />);
    await userEvent.setup().keyboard('{Control>}\\{/Control}');
    expect(drawer()).not.toBeNull();
    act(() => setViewportWidth(1200));
    await waitFor(() => expect(drawer()).toBeNull());
  });
});
