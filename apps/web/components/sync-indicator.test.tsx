// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { OFFLINE_TEXT, STOPPED_TEXT, SYNCING_TEXT, SyncIndicator } from './sync-indicator';

describe('SyncIndicator', () => {
  afterEach(cleanup);

  it('shows nothing when everything is synced', () => {
    const { container } = render(<SyncIndicator state="idle" />);
    expect(container.textContent).toBe('');
  });

  it('shows the offline line with the cloud icon', () => {
    const { container } = render(<SyncIndicator state="offline" />);
    expect(container.textContent).toBe(OFFLINE_TEXT);
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('shows "Syncing…" with an icon that spins only without reduced motion', () => {
    const { container } = render(<SyncIndicator state="syncing" />);
    expect(container.textContent).toBe(SYNCING_TEXT);
    expect(container.querySelector('svg')?.getAttribute('class')).toContain('motion-safe:animate-spin');
  });

  it('shows the offline line for an error: no third text', () => {
    const { container } = render(<SyncIndicator state="error" />);
    expect(container.textContent).toBe(OFFLINE_TEXT);
  });

  it('promises no sync once only a reload starts it again, offline too', () => {
    for (const state of ['error', 'offline'] as const) {
      const { container, unmount } = render(<SyncIndicator state={state} stopped />);
      expect(container.textContent).toBe(STOPPED_TEXT);
      expect(screen.getByText(STOPPED_TEXT).className).not.toContain('sr-only');
      unmount();
    }
  });

  it('is not a live region: the announcer in the shell speaks for it', () => {
    render(<SyncIndicator state="offline" />);
    expect(screen.queryByRole('status')).toBeNull();
  });
});
