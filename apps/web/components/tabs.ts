/**
 * The one look of a set of tabs or a switch: a `surface/hover` track with the chosen item raised on it. Link tabs
 * ("Issues | Overview") and `segmented/control` share it. Its own file, so a page doesn't load another for it.
 */
export const tabTrack = 'inline-flex h-button shrink-0 gap-2 rounded-8 border border-transparent bg-surface-hover p-2';

export const tabItem =
  'touch-target relative inline-flex select-none items-center justify-center gap-6 rounded-6 text-body-medium transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:duration-(--motion-hover-in)';

/**
 * Forced colors drops the fill and the shadow, so the chosen item has an outline there; it gives way to the 2 px focus
 * ring, on a link and on a segment's label.
 */
export const forcedColorsSelected =
  'forced-colors:not-focus-visible:not-has-focus-visible:outline-1 forced-colors:not-focus-visible:not-has-focus-visible:-outline-offset-1 forced-colors:not-focus-visible:not-has-focus-visible:outline-solid';

export const tabSelected = `bg-surface-segment-selected text-text-primary shadow-control ${forcedColorsSelected}`;

export const tabIdle = 'text-text-tertiary hover:bg-surface-chip hover:text-text-primary';

/** A link tab. The ring is inset, so the track doesn't clip it. */
export const tabLink = (current: boolean) => `${tabItem} px-8 -outline-offset-2 ${current ? tabSelected : tabIdle}`;
