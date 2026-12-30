// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StoreProvider } from '../lib/store/hooks';
import { sidebarStore } from '../lib/store/sidebar-fixture';
import { isChecked } from '../lib/testing/checked';
import { readThemeChoice, setThemeChoice } from '../lib/theme';
import { AppearancePage } from './appearance-page';
import { themeCommand } from './theme-command';

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/settings/appearance',
  useParams: () => ({ workspace: 'acme' }),
  useRouter: () => ({ push: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  setThemeChoice('system');
});

describe('the Appearance page', () => {
  it('shows the current choice and applies another at once', async () => {
    const user = userEvent.setup();
    render(
      <StoreProvider store={sidebarStore()}>
        <AppearancePage />
      </StoreProvider>,
    );
    const radio = (name: string) => screen.getByRole('radio', { name });
    expect(isChecked(radio('System'))).toBe(true);

    await user.click(radio('Light'));

    expect(isChecked(radio('Light'))).toBe(true);
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(readThemeChoice()).toBe('light');
  });
});

describe('"Change theme…" in the command menu', () => {
  it('lists the three choices, marks the current one and sets the picked one', () => {
    setThemeChoice('dark');
    const menu = { close: () => {}, afterClose: () => {} };
    const step = themeCommand(readThemeChoice).run(menu);
    if (!step) throw new Error('no step');
    expect(step.commands.map((command) => [command.title, command.description])).toEqual([
      ['System', undefined],
      ['Light', undefined],
      ['Dark', 'Current'],
    ]);
    step.commands[0]?.run(menu);
    expect(readThemeChoice()).toBe('system');
  });
});
