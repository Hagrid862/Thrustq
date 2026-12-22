// The issues a source could not be read in full. Such an issue is left out, never made half: a later run does not
// change an issue that is already there, so it would stay wrong. A run that can read it then makes it whole.

export interface Unreadable {
  /** How a person knows it (`ENG-4`). */
  readonly ref: string;
  /** What the source answered. */
  readonly message: string;
}

/**
 * Leaves out, and adds to `unreadable`, the sub-issues of an issue that was left out: made without it they would be
 * top-level, and a later run does not move an issue. One that has sub-issues of its own is top-level anyway and stays.
 */
export function leaveOutSubIssues<T>(
  issues: readonly T[],
  unreadable: Unreadable[],
  link: (issue: T) => { readonly ref: string; readonly parentRef: string | null },
): T[] {
  const out = new Set(unreadable.map((entry) => entry.ref));
  const parents = new Set(issues.map((issue) => link(issue).parentRef));
  return issues.filter((issue) => {
    const { ref, parentRef } = link(issue);
    if (parentRef === null || !out.has(parentRef) || parents.has(ref)) return true;
    unreadable.push({ ref, message: `left out with its parent ${parentRef}` });
    return false;
  });
}

/** The lines for the end of a report or a verify; none when everything was read. */
export function formatUnreadable(source: string, unreadable: readonly Unreadable[]): string[] {
  if (unreadable.length === 0) return [];
  return [
    `Could not be read from ${source}, so left out (${unreadable.length}). Run it again to try these:`,
    ...unreadable.map((entry) => `  ${entry.ref}: ${entry.message}`),
  ];
}
