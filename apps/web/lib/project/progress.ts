/**
 * How a project's progress reads (F20, #205). The numbers come from `selectProjectProgress`: `done` is the issues in
 * Done, `total` every issue except the Canceled ones.
 */

type Progress = { done: number; total: number };

/** "3/7", the progress as it is written (glossary: done of total). */
export function projectProgressText({ done, total }: Progress): string {
  return `${done}/${total}`;
}

/** "8 of 21 points done" (#775): the estimates of the done issues out of the estimates of them all. */
export function pointsLabel({ done, total }: Progress): string {
  return `${done} of ${total} point${total === 1 ? '' : 's'} done`;
}

/** "3 of 7 issues done", the progress as it is read (accessibility.md). */
export function projectProgressLabel({ done, total }: Progress): string {
  return `${done} of ${total} issue${total === 1 ? '' : 's'} done`;
}
