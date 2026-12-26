/** How a project's (or an initiative's) dates and progress read (#696, #709). No mutation: any component reads it. */
import { dueLabel } from '../board/format-due';

/** A calendar day in the app's one date format (`dueLabel`): "Dec 12", with the year in another one; `null` for none. */
export function dayLabel(value: string | null): string | null {
  return value ? dueLabel(value) : null;
}

/** "3 of 5 done", for beside a bar that shows the share; "No issues" for nothing to count. */
export function progressText({ done, total }: { done: number; total: number }): string {
  return total === 0 ? 'No issues' : `${done} of ${total} done`;
}

/** "3 of 5 done (60%)"; "No issues" for nothing to count. */
export function progressSentence({ done, total }: { done: number; total: number }): string {
  if (total === 0) return 'No issues';
  return `${done} of ${total} done (${Math.round((done / total) * 100)}%)`;
}
