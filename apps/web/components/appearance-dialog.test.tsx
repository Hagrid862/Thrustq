// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { isChecked } from '../lib/testing/checked';
import { readThemeChoice, setThemeChoice } from '../lib/theme';
import { AppearanceDialog } from './appearance-dialog';
import { themeCommand } from './theme-command';

afterEach(() => {
  cleanup();
  setThemeChoice('system');
});

describe('the theme dialog', () => {
  it('shows the current choice and applies another at once', async () => {
    const user = userEvent.setup();
    render(<AppearanceDialog open onOpenChange={() => {}} />);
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
