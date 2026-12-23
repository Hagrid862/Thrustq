/**
 * The theme the person chose (#699): light, dark, or the system's. Kept per browser in a cookie, like the sidebar's
 * width, so the server renders the page in it: no flash, and no script before the first paint. `system` is the
 * default and keeps no cookie; the CSS then follows `prefers-color-scheme` (`scripts/tokens.ts`).
 */
export const THEME_COOKIE = 'thrustq-theme';

export const themeChoices = ['system', 'light', 'dark'] as const;
export type ThemeChoice = (typeof themeChoices)[number];

export const themeNames: Record<ThemeChoice, string> = { system: 'System', light: 'Light', dark: 'Dark' };

/** `surface/bg` of each theme: the colour of the browser's own bars (`theme-color`). A test compares it with the tokens. */
export const themeColors = { light: '#F4F6F5', dark: '#0B0D0D' } as const;

/** How long the cookie of a choice lasts. A page load renews it (`proxy.ts`). */
export const THEME_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

/** Anything but `light` and `dark` (no cookie, a damaged one) is the system's. */
export function parseThemeChoice(value: string | null | undefined): ThemeChoice {
  return value === 'light' || value === 'dark' ? value : 'system';
}

export function readThemeChoice(): ThemeChoice {
  const found = document.cookie.split('; ').find((entry) => entry.startsWith(`${THEME_COOKIE}=`));
  return parseThemeChoice(found?.slice(THEME_COOKIE.length + 1));
}

/** The `theme-color` metas, one per system mode (`app/layout.tsx`). A chosen theme gives both its own colour. */
export function themeColorMetas(choice: ThemeChoice) {
  return (['light', 'dark'] as const).map((mode) => ({
    media: `(prefers-color-scheme: ${mode})`,
    color: themeColors[choice === 'system' ? mode : choice],
  }));
}

/** Puts the choice on the page that is open: the server does the same on the next load. */
export function applyTheme(choice: ThemeChoice) {
  if (choice === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = choice;
  for (const { media, color } of themeColorMetas(choice)) {
    document.querySelector(`meta[name="theme-color"][media="${media}"]`)?.setAttribute('content', color);
  }
}

const listeners = new Set<() => void>();

export function setThemeChoice(choice: ThemeChoice) {
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  const age = choice === 'system' ? 0 : THEME_MAX_AGE_SECONDS;
  // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is not in every supported browser.
  document.cookie = `${THEME_COOKIE}=${choice}; Path=/; Max-Age=${age}; SameSite=Lax${secure}`;
  applyTheme(choice);
  for (const listener of listeners) listener();
}

export function subscribeToTheme(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
