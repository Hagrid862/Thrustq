// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import dark from '../tokens/dark.json';
import light from '../tokens/light.json';
import { listTokens } from '../tokens/list';
import {
  parseThemeChoice,
  readThemeChoice,
  setThemeChoice,
  subscribeToTheme,
  themeColorMetas,
  themeColors,
} from './theme';

const background = (tree: object) => listTokens(tree).find((token) => token.cssName === '--surface-bg')?.value;

describe('the theme choice', () => {
  afterEach(() => {
    setThemeChoice('system');
    document.head.innerHTML = '';
  });

  it('is the system’s unless it says light or dark', () => {
    expect(['light', 'dark', 'system', 'blue', '', undefined].map(parseThemeChoice)).toEqual([
      'light',
      'dark',
      'system',
      'system',
      'system',
      'system',
    ]);
  });

  it('keeps the choice in a cookie, puts it on the page and tells who listens', () => {
    for (const { media, color } of themeColorMetas('system')) {
      document.head.insertAdjacentHTML('beforeend', `<meta name="theme-color" media="${media}" content="${color}">`);
    }
    const contents = () => [...document.querySelectorAll('meta')].map((meta) => meta.content);
    const listener = vi.fn();
    const unsubscribe = subscribeToTheme(listener);

    setThemeChoice('light');
    expect(readThemeChoice()).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(contents()).toEqual([themeColors.light, themeColors.light]);
    expect(listener).toHaveBeenCalledTimes(1);

    setThemeChoice('system');
    expect(readThemeChoice()).toBe('system');
    expect(document.cookie).not.toContain('thrustq-theme');
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(contents()).toEqual([themeColors.light, themeColors.dark]);
    unsubscribe();
  });

  it('colours the browser bars with the background token', () => {
    expect(themeColors).toEqual({ light: background(light), dark: background(dark) });
  });
});
