/**
 * The sidebar's remembered state (layout.md, "Sidebar behavior"): collapsed or not, and the width it was dragged
 * to. Both are kept per browser in cookies, not `localStorage`, so the server renders the shell in the remembered
 * state: no flash of the open sidebar and no hydration mismatch. Nothing in them is personal or secret.
 */

/** `1` while the sidebar is collapsed (width 0, peek on hover). Missing means open. */
export const SIDEBAR_COLLAPSED_COOKIE = 'thrustq-sidebar-collapsed';
/** The dragged width in px, 200–320. Missing means the default: 240 from 1280 px, 220 below. */
export const SIDEBAR_WIDTH_COOKIE = 'thrustq-sidebar-width';

/** The drag range (layout.md: "between 200 and 320 px"). */
export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 320;

/** The default width from 1280 px (`size/sidebar`), and the default from 1024 to 1279 px. */
export const SIDEBAR_DEFAULT_WIDTH = 240;
export const SIDEBAR_COMPACT_WIDTH = 220;
/** Where the default width becomes 240: Tailwind's `xl`, which the dock's classes use. */
export const WIDE_QUERY = '(min-width: 1280px)';

/** One keyboard step of the resize handle: `space/8`. */
export const SIDEBAR_WIDTH_STEP = 8;

/** A year: "remembered per browser" should outlive a session. */
const MAX_AGE = 60 * 60 * 24 * 365;

/** Keeps a width inside 200–320 and on whole pixels. */
export function clampSidebarWidth(width: number) {
  return Math.round(Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, width)));
}

export function parseSidebarCollapsed(value: string | undefined) {
  return value === '1';
}

/** A remembered width, or `null` for the default. Anything that isn't a number is ignored. */
export function parseSidebarWidth(value: string | undefined) {
  if (!value || !/^\d{1,4}$/.test(value)) return null;
  return clampSidebarWidth(Number(value));
}

function writeCookie(name: string, value: string | null) {
  // Secure over https, so the browser never sends it in clear; a local http app can't keep a Secure cookie.
  const secure = window.location.protocol === 'https:' ? '; secure' : '';
  const attributes = `; path=/; max-age=${value === null ? 0 : MAX_AGE}; samesite=lax${secure}`;
  // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is missing in Firefox; this cookie is a plain UI preference.
  document.cookie = `${name}=${value ?? ''}${attributes}`;
}

export function saveSidebarCollapsed(collapsed: boolean) {
  writeCookie(SIDEBAR_COLLAPSED_COOKIE, collapsed ? '1' : null);
}

/** `null` forgets the width, back to the default. */
export function saveSidebarWidth(width: number | null) {
  writeCookie(SIDEBAR_WIDTH_COOKIE, width === null ? null : String(clampSidebarWidth(width)));
}
