// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setSingleKeyShortcuts, singleKeyShortcutsEnabled } from '../lib/shortcuts/preference';
import { shortcutSheet } from '../lib/shortcuts/sheet';
import { StoreProvider } from '../lib/store/hooks';
import { sidebarStore } from '../lib/store/sidebar-fixture';
import { isChecked } from '../lib/testing/checked';
import { KeyboardPage } from './keyboard-page';

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/settings/keyboard',
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => ({ push: vi.fn() }),
}));

function setup() {
  render(
    <StoreProvider store={sidebarStore()}>
      <KeyboardPage />
    </StoreProvider>,
  );
  return userEvent.setup();
}

describe('the Keyboard shortcuts page', () => {
  afterEach(() => {
    cleanup();
    setSingleKeyShortcuts(true);
  });

  it('has a tile for each part of the app, with its shortcuts', () => {
    setup();
    for (const { title, rows } of shortcutSheet('')) {
      expect(within(screen.getByRole('list', { name: title })).getAllByRole('listitem')).toHaveLength(rows.length);
    }
  });

  it('turns the single-key shortcuts off, at once', async () => {
    const user = setup();
    const toggle = screen.getByRole('switch', { name: /Single-key shortcuts/ });
    expect(isChecked(toggle)).toBe(true);
    await user.click(toggle);
    expect(isChecked(toggle)).toBe(false);
    expect(singleKeyShortcutsEnabled()).toBe(false);
  });

  it('narrows the list by typing, and says when nothing is left', async () => {
    const user = setup();
    const search = screen.getByRole('searchbox', { name: 'Search shortcuts' });
    await user.type(search, 'zzz');
    expect((await screen.findByRole('status')).textContent).toBe('No shortcuts found');
    await waitFor(() => expect(screen.queryAllByRole('list', { name: shortcutSheet('')[0]?.title })).toEqual([]));
    await user.clear(search);
    expect(screen.getByRole('list', { name: shortcutSheet('')[0]?.title })).toBeDefined();
  });
});
