// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type SidebarMode, saveSidebarMode } from '../lib/sidebar-state';
import { setViewportWidth } from '../lib/testing/viewport';
import { SidebarProvider, useSidebar } from './sidebar-provider';

function State() {
  const sidebar = useSidebar();
  return <output>{`${sidebar?.mode}, drawer ${sidebar?.drawerOpen}`}</output>;
}

const state = () => screen.getByRole('status').textContent;

function renderProvider(mode: SidebarMode = 'expanded') {
  return render(
    <SidebarProvider initialMode={mode} initialWidth={null}>
      <State />
    </SidebarProvider>,
  );
}

describe('SidebarProvider', () => {
  beforeEach(() => setViewportWidth(1440));
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    saveSidebarMode('expanded');
  });

  it('is null outside the shell', () => {
    render(<State />);
    expect(state()).toBe('undefined, drawer undefined');
  });

  it('takes ⌘\\ on Apple platforms and not Ctrl \\', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
    renderProvider();
    const user = userEvent.setup();
    await user.keyboard('{Control>}\\{/Control}');
    expect(state()).toBe('expanded, drawer false');
    await user.keyboard('{Meta>}\\{/Meta}');
    expect(state()).toBe('hidden, drawer false');
  });

  it('toggles from inside a field', async () => {
    render(
      <SidebarProvider initialMode="expanded" initialWidth={null}>
        <State />
        <textarea aria-label="Comment" />
      </SidebarProvider>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('textbox', { name: 'Comment' }));
    await user.keyboard('{Control>}\\{/Control}');
    expect(state()).toBe('hidden, drawer false');
  });

  it('hides the docked one from 1024 px and opens the drawer below', async () => {
    renderProvider();
    const user = userEvent.setup();
    await user.keyboard('{Control>}\\{/Control}');
    expect(state()).toBe('hidden, drawer false');
    act(() => setViewportWidth(800));
    await user.keyboard('{Control>}\\{/Control}');
    expect(state()).toBe('hidden, drawer true');
  });

  it('brings the icons back when it was hidden from icons only', async () => {
    renderProvider('rail');
    const user = userEvent.setup();
    await user.keyboard('{Control>}\\{/Control}');
    expect(state()).toBe('hidden, drawer false');
    await user.keyboard('{Control>}\\{/Control}');
    expect(state()).toBe('rail, drawer false');
  });

  it('does not change with the width of the window', () => {
    renderProvider('rail');
    act(() => setViewportWidth(800));
    act(() => setViewportWidth(1440));
    expect(state()).toBe('rail, drawer false');
  });
});
