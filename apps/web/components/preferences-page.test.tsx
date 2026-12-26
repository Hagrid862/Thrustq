// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { setSingleKeyShortcuts, singleKeyShortcutsEnabled } from '../lib/shortcuts/preference';
import { readThemeChoice, setThemeChoice } from '../lib/theme';
import { PreferencesPage } from './preferences-page';

afterEach(() => {
  cleanup();
  setThemeChoice('system');
  setSingleKeyShortcuts(true);
});

describe('Preferences', () => {
  it('chooses the theme of this browser, with the current one checked', async () => {
    const user = userEvent.setup();
    render(<PreferencesPage />);
    const theme = screen.getByRole('radiogroup', { name: 'Theme' });
    const choice = (name: string) => within(theme).getByRole('radio', { name }) as HTMLInputElement;
    expect(choice('System').checked).toBe(true);
    await user.click(choice('Dark'));
    expect(readThemeChoice()).toBe('dark');
    expect(choice('Dark').checked).toBe(true);
  });

  it('turns the single-key shortcuts off, and shows the sheet of all of them', async () => {
    const user = userEvent.setup();
    render(<PreferencesPage />);
    await user.click(screen.getByRole('switch', { name: /Single-key shortcuts/ }));
    expect(singleKeyShortcutsEnabled()).toBe(false);
    const show = screen.getByRole('button', { name: 'Show all shortcuts' });
    await user.click(show);
    const sheet = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    await user.click(within(sheet).getByRole('button', { name: 'Close dialog' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(show));
  });
});
