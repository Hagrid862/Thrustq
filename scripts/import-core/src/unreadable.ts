import type { Linked } from './structure.ts';

// The issues a source could not be read in full. Such an issue is left out, never made half: a later run does not
// change an issue that is already there, so it would stay wrong. A run that can read it then makes it whole.

export interface Unreadable {
  /** How a person knows it (`ENG-4`). */
  readonly ref: string;
  /** What the source answered. */
  readonly message: string;
  /** The parent the source has for it, when that much could be read. */
  readonly parentRef?: string | null;
}

/**
 * The issues that were left out, for `planStructure` and next to those that were read: an issue with a sub-issue is
 * top-level, whether that sub-issue could be read or not.
 */
export const unreadableLinks = (unreadable: readonly Unreadable[]): Linked[] =>
  unreadable.map(({ ref, parentRef }) => ({ ref, parentRef: parentRef ?? null }));

/** The lines for the end of a report or a verify; none when everything was read. */
export function formatUnreadable(source: string, unreadable: readonly Unreadable[]): string[] {
  if (unreadable.length === 0) return [];
  return [
    `Could not be read from ${source}, so left out (${unreadable.length}). Run it again to try these:`,
    ...unreadable.map((entry) => `  ${entry.ref}: ${entry.message}`),
  ];
}
