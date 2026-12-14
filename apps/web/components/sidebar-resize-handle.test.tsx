// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SIDEBAR_WIDTH_COOKIE, saveSidebarWidth } from '../lib/sidebar-state';
import { setViewportWidth } from '../lib/testing/viewport';
import { SidebarProvider, useSidebar } from './sidebar-provider';
import { SidebarResizeHandle } from './sidebar-resize-handle';

function Width() {
  return <output>{useSidebar()?.width ?? 'default'}</output>;
}

function renderHandle(width: number | null = null) {
  return render(
    <SidebarProvider initialCollapsed={false} initialWidth={width}>
      <SidebarResizeHandle onResizingChange={() => {}} />
      <Width />
    </SidebarProvider>,
  );
}

const handle = () => screen.getByRole('separator', { name: 'Resize sidebar' });
const width = () => screen.getByRole('status').textContent;

describe('SidebarResizeHandle', () => {
  beforeEach(() => setViewportWidth(1440));
  afterEach(() => {
    cleanup();
    saveSidebarWidth(null);
  });

  it('is a vertical separator with the range 200–320 and the default width as its value', () => {
    renderHandle();
    expect(handle().getAttribute('aria-orientation')).toBe('vertical');
    expect(handle().getAttribute('aria-valuemin')).toBe('200');
    expect(handle().getAttribute('aria-valuemax')).toBe('320');
    expect(handle().getAttribute('aria-valuenow')).toBe('240');
    cleanup();
    setViewportWidth(1100);
    renderHandle();
    expect(handle().getAttribute('aria-valuenow')).toBe('220');
  });

  it('drags between 200 and 320 and remembers the width on release', () => {
    renderHandle();
    const target = handle();
    target.setPointerCapture = () => {};
    target.hasPointerCapture = () => false;
    fireEvent.pointerDown(target, { button: 0, clientX: 240, pointerId: 1 });
    fireEvent.pointerMove(target, { clientX: 280, pointerId: 1 });
    expect(width()).toBe('280');
    expect(document.cookie).not.toContain(SIDEBAR_WIDTH_COOKIE);
    fireEvent.pointerMove(target, { clientX: 500, pointerId: 1 });
    expect(width()).toBe('320');
    fireEvent.pointerUp(target, { pointerId: 1 });
    expect(document.cookie).toContain(`${SIDEBAR_WIDTH_COOKIE}=320`);
  });

  it('moves with the arrow keys, Home and End, and Enter goes back to the default', async () => {
    renderHandle(240);
    const user = userEvent.setup();
    handle().focus();
    await user.keyboard('{ArrowRight}');
    expect(width()).toBe('248');
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(width()).toBe('232');
    await user.keyboard('{Home}');
    expect(width()).toBe('200');
    await user.keyboard('{End}');
    expect(width()).toBe('320');
    expect(document.cookie).toContain(`${SIDEBAR_WIDTH_COOKIE}=320`);
    await user.keyboard('{Enter}');
    expect(width()).toBe('default');
    expect(document.cookie).not.toContain(SIDEBAR_WIDTH_COOKIE);
  });
});
