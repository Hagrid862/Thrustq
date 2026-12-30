// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SyncStatus } from '../lib/sync/status';
import { contentId } from './app-shell';
import { ShellContent } from './shell-content';
import { WAITING_TEXT } from './waiting-notice';

const status = vi.hoisted(() => ({ current: {} as SyncStatus }));
vi.mock('../lib/sync/provider', () => ({ useSyncStatus: () => status.current }));
const loading: SyncStatus = { state: 'syncing', pending: 0, stopped: null, hasCopy: false };

describe('ShellContent', () => {
  afterEach(cleanup);
  status.current = loading;

  it('is the main landmark the skip link targets', () => {
    render(<ShellContent>Rows</ShellContent>);
    const main = screen.getByRole('main');
    expect(main.id).toBe(contentId);
    expect(main.textContent).toBe('Rows');
    expect(main.className).toContain('overflow-auto');
    // Positioned, or its screen-reader texts stretch the document past the window (#589).
    expect(main.classList.contains('relative')).toBe(true);
  });

  it('says why a new device still waits, ahead of the loading state', () => {
    status.current = loading;
    const { rerender } = render(<ShellContent>Rows</ShellContent>);
    expect(screen.queryByText(WAITING_TEXT)).toBeNull();
    status.current = { ...loading, waiting: true };
    rerender(<ShellContent>Rows</ShellContent>);
    expect(screen.getByRole('main').textContent).toBe(`${WAITING_TEXT}Rows`);
  });
});
