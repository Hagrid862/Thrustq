/**
 * The one look of a set of tabs or a switch: a `surface/hover` track with the chosen item raised on it. Link tabs
 * ("Issues | Overview") and `segmented/control` share it. Its own file, so a page doesn't load another for it.
 */
export const tabTrack = 'inline-flex h-button shrink-0 gap-2 rounded-8 border border-transparent bg-surface-hover p-2';

export const tabItem =
  'touch-target relative inline-flex select-none items-center justify-center gap-6 rounded-6 text-body-medium transition-colors duration-(--motion-hover-out) ease-(--motion-hover-easing) hover:duration-(--motion-hover-in)';

export const tabSelected = 'bg-surface-segment-selected text-text-primary shadow-control';

export const tabIdle = 'text-text-tertiary hover:bg-surface-chip hover:text-text-primary';

/** A link tab. The ring is inset, so the track doesn't clip it. */
export const tabLink = (current: boolean) => `${tabItem} px-8 -outline-offset-2 ${current ? tabSelected : tabIdle}`;
