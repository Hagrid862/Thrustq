// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SyncStatusState } from '../lib/sync/status';
import { setViewportWidth } from '../lib/testing/viewport';
import { ShellHeader } from './shell-header';
import { ShellSyncIndicator } from './shell-sync-indicator';
import { SidebarProvider } from './sidebar-provider';
import { OFFLINE_TEXT, SYNCING_TEXT } from './sync-indicator';

// The engine is not running in these tests: the status the hook reads is the one the test sets.
let status: { state: SyncStatusState } = { state: 'idle' };
vi.mock('../lib/sync/provider', () => ({ useSyncStatus: () => status }));

function setOnline(online: boolean) {
  status = { state: online ? 'idle' : 'offline' };
  Object.defineProperty(navigator, 'onLine', { value: online, configurable: true });
}

function open(collapsed: boolean, state: SyncStatusState) {
  status = { state };
  return render(
    <SidebarProvider initialMode={collapsed ? 'hidden' : 'expanded'} initialWidth={null}>
      <ShellHeader title="WEB" actions={<button type="button">Filter</button>} />
    </SidebarProvider>,
  );
}

describe('ShellSyncIndicator', () => {
  beforeEach(() => setViewportWidth(1440));
  afterEach(() => {
    cleanup();
    setOnline(true);
  });

  it('shows nothing in the header while everything is synced, whichever way the sidebar is', () => {
    for (const collapsed of [false, true]) {
      const { container, unmount } = open(collapsed, 'idle');
      expect(container.querySelector('[data-sync-state]')).toBeNull();
      unmount();
    }
  });

  it('shows the offline line in the header when the sidebar is collapsed, and drops it when the connection is back', () => {
    const { container, rerender } = open(true, 'offline');
    const line = screen.getByRole('banner').querySelector('[data-sync-state]');
    expect(line?.textContent).toBe(OFFLINE_TEXT);
    // Collapsed: not hidden at any width.
    expect(line?.parentElement?.className).not.toContain('lg:hidden');

    status = { state: 'idle' };
    rerender(
      <SidebarProvider initialMode="hidden" initialWidth={null}>
        <ShellHeader title="WEB" actions={<button type="button">Filter</button>} />
      </SidebarProvider>,
    );
    expect(container.querySelector('[data-sync-state]')).toBeNull();
  });

  it('shows "Syncing…" the same way', () => {
    open(true, 'syncing');
    const line = screen.getByRole('banner').querySelector('[data-sync-state]');
    expect(line?.textContent).toBe(SYNCING_TEXT);
    expect(line?.querySelector('svg')?.getAttribute('class')).toContain('motion-safe:animate-spin');
  });

  it('is hidden from 1024 px while the sidebar is open, as its own footer line shows it there, and drawn below', () => {
    open(false, 'offline');
    const line = screen.getByRole('banner').querySelector('[data-sync-state]');
    expect(line?.textContent).toBe(OFFLINE_TEXT);
    expect(line?.parentElement?.className).toContain('lg:hidden');
  });

  it('says an error as the offline line: no third text', () => {
    open(true, 'error');
    expect(screen.getByRole('banner').querySelector('[data-sync-state]')?.textContent).toBe(OFFLINE_TEXT);
  });

  it('keeps the words for a screen reader and the title below 768 px, where the phone header shows the icon alone', () => {
    open(true, 'offline');
    const text = screen.getByText(OFFLINE_TEXT);
    expect(text.className).toContain('max-md:sr-only');
    expect(text.parentElement?.getAttribute('title')).toBe(OFFLINE_TEXT);
  });

  it('is not a live region and takes no tab stop: SyncAnnouncer speaks, once', () => {
    open(true, 'offline');
    expect(screen.queryByRole('status')).toBeNull();
    expect(
      screen
        .getByRole('banner')
        .querySelector('[data-sync-state] [tabindex], [data-sync-state] a, [data-sync-state] button'),
    ).toBeNull();
  });

  it('renders nothing outside the sidebar provider', () => {
    status = { state: 'offline' };
    const { container } = render(<ShellSyncIndicator />);
    expect(container.textContent).toBe('');
  });
});
