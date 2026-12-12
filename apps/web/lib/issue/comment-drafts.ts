/**
 * The unsent text of the comment box, kept per person, workspace and issue so it survives a reload, a closed tab and a
 * post that was refused (F13: "lost access while writing: the text is kept as a draft"). `localStorage`, not the
 * local database: a draft is not a synced row, and a schema change would drop the confirmed copy. Sign-out clears all
 * of it (`clearCommentDrafts`), because nothing may outlive the local copy (F21).
 *
 * Besides the draft, a comment that is posted but not yet accepted by the server leaves a pending record (its text,
 * by comment ID). The box clears at post time, so a page reloaded while the comment waits in the offline queue would
 * lose the text if the server then refused it: the record lets the next page bring it back (`takePendingPost`).
 *
 * Storage can be blocked or full (private mode): then there is no draft, and typing still works.
 */

const PREFIX = 'thrustq:comment-draft:';
const PENDING_PREFIX = 'thrustq:comment-pending:';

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

const pendingKey = (owner: DraftOwner, commentId: string) =>
  `${PENDING_PREFIX}${owner.userId}:${owner.workspaceId}:${owner.issueId}:${commentId}`;

/** Notes the text of a comment that was posted and may still be refused. */
export function addPendingPost(owner: DraftOwner, commentId: string, body: string): void {
  try {
    window.localStorage.setItem(pendingKey(owner, commentId), body);
  } catch {
    // Blocked or full: a refusal after a reload can't bring this text back.
  }
}

/** The comments of this issue whose posts are not settled, as `[commentId, body]`. */
export function pendingPosts(owner: DraftOwner): [string, string][] {
  const prefix = pendingKey(owner, '');
  try {
    return Object.keys(window.localStorage)
      .filter((key) => key.startsWith(prefix))
      .map((key): [string, string] => [key.slice(prefix.length), window.localStorage.getItem(key) ?? ''])
      .filter(([, body]) => body !== '');
  } catch {
    return [];
  }
}

/** Forgets a pending post and returns its text, or `null` when there was none: only the first caller gets the text. */
export function takePendingPost(owner: DraftOwner, commentId: string): string | null {
  try {
    const key = pendingKey(owner, commentId);
    const body = window.localStorage.getItem(key);
    window.localStorage.removeItem(key);
    return body;
  } catch {
    return null;
  }
}

/** Removes every draft and pending post of every person (sign-out). */
export function clearCommentDrafts(): void {
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith(PREFIX) || key.startsWith(PENDING_PREFIX)) window.localStorage.removeItem(key);
    }
  } catch {
    // Storage blocked: there is no draft to forget.
  }
}
