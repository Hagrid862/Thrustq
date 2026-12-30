/**
 * The sidebar's remembered state (layout.md, "Sidebar behavior"): shown, icons only or hidden, and the width it was
 * dragged to. Both are kept per browser in cookies, not `localStorage`, so the server renders the shell in the remembered
 * state: no flash of the open sidebar and no hydration mismatch. Nothing in them is personal or secret.
 */

/** Shown in full, icons only, or out of the way. Lurt's names. Only the person changes it, never the pointer. */
export type SidebarMode = 'expanded' | 'rail' | 'hidden';

/** `1` while the sidebar is hidden, `rail` while it shows icons only. Missing means shown. The name predates the rail. */
export const SIDEBAR_MODE_COOKIE = 'thrustq-sidebar-collapsed';
/** The dragged width in px, 200–320. Missing means the default. */
export const SIDEBAR_WIDTH_COOKIE = 'thrustq-sidebar-width';

/** The drag range (layout.md: "between 200 and 320 px"). */
export const SIDEBAR_MIN_WIDTH = 200;
export const SIDEBAR_MAX_WIDTH = 320;

/** The default width (`size/sidebar`). */
export const SIDEBAR_DEFAULT_WIDTH = 264;

/** A year: "remembered per browser" should outlive a session. */
const MAX_AGE = 60 * 60 * 24 * 365;

const modeValues = { expanded: null, rail: 'rail', hidden: '1' } as const satisfies Record<SidebarMode, string | null>;

/** Keeps a width inside 200–320 and on whole pixels. */
export function clampSidebarWidth(width: number) {
  return Math.round(Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, width)));
}

export function parseSidebarMode(value: string | undefined): SidebarMode {
  if (value === modeValues.hidden) return 'hidden';
  return value === modeValues.rail ? 'rail' : 'expanded';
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

export function saveSidebarMode(mode: SidebarMode) {
  writeCookie(SIDEBAR_MODE_COOKIE, modeValues[mode]);
}

/** `null` forgets the width, back to the default. */
export function saveSidebarWidth(width: number | null) {
  writeCookie(SIDEBAR_WIDTH_COOKIE, width === null ? null : String(clampSidebarWidth(width)));
}
