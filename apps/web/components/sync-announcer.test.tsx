// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SyncAnnouncer } from './sync-announcer';
import { OFFLINE_TEXT } from './sync-indicator';

function setOnline(online: boolean) {
  Object.defineProperty(navigator, 'onLine', { value: online, configurable: true });
  act(() => {
    window.dispatchEvent(new Event(online ? 'online' : 'offline'));
  });
}

describe('SyncAnnouncer', () => {
  afterEach(() => {
    cleanup();
    setOnline(true);
  });

  it('keeps one polite live region, empty while synced', () => {
    render(<SyncAnnouncer />);
    const region = screen.getByRole('status');
    expect(region.getAttribute('aria-live')).toBe('polite');
    expect(region.textContent).toBe('');
  });

  it('says the offline line when the connection drops, in the same region, and clears it when it returns', () => {
    render(<SyncAnnouncer />);
    const region = screen.getByRole('status');
    setOnline(false);
    expect(screen.getByRole('status')).toBe(region);
    expect(region.textContent).toBe(OFFLINE_TEXT);
    setOnline(true);
    expect(region.textContent).toBe('');
  });
});
