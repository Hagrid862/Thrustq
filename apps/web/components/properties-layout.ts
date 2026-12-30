import { cx } from '../lib/cx';

/**
 * The layout of a page about one thing (an issue, a project's overview, an initiative), in a `ShellContent` with
 * `width="page"` (lurt.md, "Content widths"): 760 px of text and, from 1024 px, the 300 px tile of the properties beside
 * it, 32 px apart: 1092 px centred in the content card, with at least 24 px at its sides. Below 1024 px one centred
 * column. The caller adds the grid's rows and where the parts stand in them.
 */
export const propertiesGrid =
  'grid min-h-full grid-cols-[minmax(0,1fr)] content-start items-start lg:mx-auto lg:max-w-[min(68.25rem,100%-3rem)] lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-x-8';

const part = 'w-full max-lg:max-w-202 max-lg:justify-self-center max-lg:px-6 max-md:px-2';

/** A part of the text column: 760 of text, and its padding below 1024 px. */
export const propertiesColumn = cx(part, 'lg:col-start-1');

/** Around the tile, which stays in view while the page scrolls. */
export const propertiesAside = cx(part, 'lg:sticky lg:top-0 lg:col-start-2 lg:row-start-1');
