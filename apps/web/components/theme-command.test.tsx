// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { readThemeChoice, setThemeChoice } from '../lib/theme';
import { themeCommand } from './theme-command';

afterEach(() => {
  setThemeChoice('system');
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
