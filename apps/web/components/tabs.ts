/**
 * The looks of a switch and of page tabs. A switch (`segmented/control`) is a `surface/hover` track with the chosen item
 * raised on it. Link tabs ("Issues  Overview") are pages, not a setting, so they have no track: the current one is a
 * quiet chip. Its own file, so a page doesn't load another for it.
 */
export const tabTrack = 'inline-flex h-button shrink-0 gap-2 rounded-8 border border-transparent bg-surface-hover p-2';

const itemBase =
  'touch-target relative inline-flex select-none items-center justify-center gap-6 text-body-medium transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:duration-(--motion-hover-in)';

export const tabItem = `${itemBase} rounded-6`;

/**
 * Forced colors drops the fill and the shadow, so the chosen item has an outline there; it gives way to the 2 px focus
 * ring, on a link and on a segment's label.
 */
export const forcedColorsSelected =
  'forced-colors:not-focus-visible:not-has-focus-visible:outline-1 forced-colors:not-focus-visible:not-has-focus-visible:-outline-offset-1 forced-colors:not-focus-visible:not-has-focus-visible:outline-solid';

export const tabSelected = `bg-surface-segment-selected text-text-primary shadow-control ${forcedColorsSelected}`;

export const tabIdle = 'text-text-tertiary hover:bg-surface-chip hover:text-text-primary';

/** The row of link tabs. */
export const linkTrack = 'inline-flex h-button shrink-0 gap-2';

/** A link tab. The ring is inset, so nothing around it clips it. */
export const tabLink = (current: boolean) =>
  `${tabItem} rounded-8 border border-transparent px-10 -outline-offset-2 ${
    current ? `bg-surface-chip text-text-primary ${forcedColorsSelected}` : tabIdle
  }`;
