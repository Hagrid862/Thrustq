// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveSidebarCollapsed } from '../lib/sidebar-state';
import { setViewportWidth } from '../lib/testing/viewport';
import { SidebarProvider, useSidebar } from './sidebar-provider';

function State() {
  const sidebar = useSidebar();
  return (
    <>
      <output>{`collapsed ${sidebar?.collapsed}, drawer ${sidebar?.drawerOpen}, peeking ${sidebar?.peeking}`}</output>
      <button type="button" onClick={() => sidebar?.setPeeking(true)}>
        Peek
      </button>
    </>
  );
}

const state = () => screen.getByRole('status').textContent;

function renderProvider(collapsed = false) {
  return render(
    <SidebarProvider initialCollapsed={collapsed} initialWidth={null}>
      <State />
    </SidebarProvider>,
  );
}

describe('SidebarProvider', () => {
  beforeEach(() => setViewportWidth(1440));
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    saveSidebarCollapsed(false);
  });

  it('is null outside the shell', () => {
    render(<State />);
    expect(state()).toBe('collapsed undefined, drawer undefined, peeking undefined');
  });

  it('takes ⌘\\ on Apple platforms and not Ctrl \\', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    renderProvider();
    const user = userEvent.setup();
    await user.keyboard('{Control>}\\{/Control}');
    expect(state()).toBe('collapsed false, drawer false, peeking false');
    await user.keyboard('{Meta>}\\{/Meta}');
    expect(state()).toBe('collapsed true, drawer false, peeking false');
  });

  it('toggles from inside a field', async () => {
    render(
      <SidebarProvider initialCollapsed={false} initialWidth={null}>
        <State />
        <textarea aria-label="Comment" />
      </SidebarProvider>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('textbox', { name: 'Comment' }));
    await user.keyboard('{Control>}\\{/Control}');
    expect(state()).toBe('collapsed true, drawer false, peeking false');
  });

  it('hides the peeking sidebar on Esc', async () => {
    renderProvider(true);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Peek' }));
    await user.keyboard('{Escape}');
    expect(state()).toBe('collapsed true, drawer false, peeking false');
  });

  it('collapses from 1024 px and opens the drawer below', async () => {
    renderProvider();
    const user = userEvent.setup();
    await user.keyboard('{Control>}\\{/Control}');
    expect(state()).toBe('collapsed true, drawer false, peeking false');
    act(() => setViewportWidth(800));
    await user.keyboard('{Control>}\\{/Control}');
    expect(state()).toBe('collapsed true, drawer true, peeking false');
  });

  it('stops peeking when the window narrows below 1024 px', async () => {
    renderProvider(true);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Peek' }));
    expect(state()).toBe('collapsed true, drawer false, peeking true');
    act(() => setViewportWidth(800));
    expect(state()).toBe('collapsed true, drawer false, peeking false');
  });
});
