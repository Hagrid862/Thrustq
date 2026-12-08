// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { OFFLINE_TEXT, SYNCING_TEXT, SyncIndicator } from './sync-indicator';

describe('SyncIndicator', () => {
  afterEach(cleanup);

  it('shows nothing when everything is synced, but keeps its live region', () => {
    const { container } = render(<SyncIndicator state="idle" />);
    expect(screen.getByRole('status').childElementCount).toBe(0);
    expect(container.textContent).toBe('');
  });

  it('announces the offline line politely', () => {
    render(<SyncIndicator state="offline" />);
    const region = screen.getByRole('status');
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.textContent).toBe(OFFLINE_TEXT);
  });

  it('shows "Syncing…" outside the live region, so a poll is never announced', () => {
    const { container } = render(<SyncIndicator state="syncing" />);
    expect(screen.getByRole('status').textContent).toBe('');
    expect(container.textContent).toBe(SYNCING_TEXT);
    // The icon spins only without reduced motion.
    expect(container.querySelector('svg')?.getAttribute('class')).toContain('motion-safe:animate-spin');
  });

  it('shows the offline line for an error: no third text', () => {
    render(<SyncIndicator state="error" />);
    expect(screen.getByRole('status').textContent).toBe(OFFLINE_TEXT);
  });

  it('keeps one live region through a connection drop: offline, syncing, idle', () => {
    const { rerender, container } = render(<SyncIndicator state="offline" />);
    const region = screen.getByRole('status');
    rerender(<SyncIndicator state="syncing" />);
    expect(screen.getByRole('status')).toBe(region);
    expect(container.textContent).toBe(SYNCING_TEXT);
    rerender(<SyncIndicator state="idle" />);
    expect(screen.getByRole('status')).toBe(region);
    expect(container.textContent).toBe('');
  });
});
