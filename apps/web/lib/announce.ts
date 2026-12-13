/**
 * Polite announcements for a change the person made (accessibility.md, Optimistic updates; WCAG 4.1.3). Plain
 * TypeScript with no React, like the toast store, so a hook or a command can say "Status set to Done" and
 * `OwnChangeAnnouncer` (in the shell) puts it in a live region. Nothing is drawn: sighted people see the change itself.
 *
 * The issue view already says what changed on an issue by a pull (`ChangeAnnouncer` in issue-properties); it asks
 * `madeRecentChange` so your own change, said here, is not said twice.
 */

export type Announcement = { id: number; text: string };

/** At most this many stay in the region; the oldest is dropped. */
export const ANNOUNCEMENT_LIMIT = 3;
/** How long a line stays in the region before it is removed, long enough for a screen reader to read it. */
export const ANNOUNCEMENT_SHOWN_MS = 5000;
/** How long after an own change the issue view's pull announcer stays quiet about that issue. */
export const OWN_CHANGE_WINDOW_MS = 2000;

const empty: readonly Announcement[] = [];
const listeners = new Set<() => void>();
const ownChanges = new Map<string, number>();
let entries = empty;
let count = 0;

function update(next: readonly Announcement[]) {
  entries = next;
  for (const listener of listeners) listener();
}

/**
 * Says `text` in the polite live region. Each call adds a new line, so the same text twice in a row (Done, Todo, Done)
 * is announced twice. Only for the person's own accepted change: not for polls, syncs or rollbacks (a toast says those).
 */
export function announce(text: string) {
  count += 1;
  const id = count;
  update([...entries, { id, text }].slice(-ANNOUNCEMENT_LIMIT));
  setTimeout(() => update(entries.filter((entry) => entry.id !== id)), ANNOUNCEMENT_SHOWN_MS);
}

/** Notes that the person is about to change `issueId`, before the change reaches the store. */
export function noteOwnChange(issueId: string) {
  ownChanges.set(issueId, Date.now());
}

/** Whether the person changed `issueId` a moment ago, so its change is already announced by `announce`. */
export function madeRecentChange(issueId: string): boolean {
  const at = ownChanges.get(issueId);
  return at !== undefined && Date.now() - at < OWN_CHANGE_WINDOW_MS;
}

export function subscribeToAnnouncements(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Oldest first. The same array until something changes. */
export function getAnnouncements() {
  return entries;
}

/** For tests: forget everything. */
export function resetAnnouncements() {
  ownChanges.clear();
  update(empty);
}
