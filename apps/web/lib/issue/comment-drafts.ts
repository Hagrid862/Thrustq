/**
 * The unsent text of the comment box, kept per person, workspace and issue so it survives a reload, a closed tab and a
 * post that was refused (F13: "lost access while writing: the text is kept as a draft"). `localStorage`, not the
 * local database: a draft is not a synced row, and a schema change would drop the confirmed copy. Sign-out clears all
 * of it (`clearCommentDrafts`), because nothing may outlive the local copy (F21).
 *
 * Storage can be blocked or full (private mode): then there is no draft, and typing still works.
 */

const PREFIX = 'thrustq:comment-draft:';

export type DraftOwner = { userId: string; workspaceId: string; issueId: string };

const keyOf = ({ userId, workspaceId, issueId }: DraftOwner) => `${PREFIX}${userId}:${workspaceId}:${issueId}`;

/** The saved text, or `''` when there is none or storage is unavailable. */
export function readCommentDraft(owner: DraftOwner): string {
  try {
    return window.localStorage.getItem(keyOf(owner)) ?? '';
  } catch {
    return '';
  }
}

/** Saves the text; an empty text removes the draft. */
export function writeCommentDraft(owner: DraftOwner, text: string): void {
  try {
    if (text === '') window.localStorage.removeItem(keyOf(owner));
    else window.localStorage.setItem(keyOf(owner), text);
  } catch {
    // Blocked or full: this text is not kept across a reload.
  }
}

export function clearCommentDraft(owner: DraftOwner): void {
  writeCommentDraft(owner, '');
}

/** Removes every draft of every person (sign-out). */
export function clearCommentDrafts(): void {
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith(PREFIX)) window.localStorage.removeItem(key);
    }
  } catch {
    // Storage blocked: there is no draft to forget.
  }
}
