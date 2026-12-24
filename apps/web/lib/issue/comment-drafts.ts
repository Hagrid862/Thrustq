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
 * There is one draft per person and box (the issue's, and each thread's), and every open copy of a box shows it (`followOtherTabs`): a box with its own text
 * would save it over the others', or post a copy of a comment another tab already sent.
 *
 * Storage can be blocked or full (private mode): then there is no draft, and typing still works.
 */

const PREFIX = 'thrustq:comment-draft:';
const PENDING_PREFIX = 'thrustq:comment-pending:';
const RETURNED_PREFIX = 'thrustq:comment-returned:';

/** `threadId`: the box that replies in that thread (#695) has a draft and pending posts of its own. */
export type DraftOwner = { userId: string; workspaceId: string; issueId: string; threadId?: string };

// `~`, so that the keys of a thread don't start like the pending posts of the issue's own box.
const boxOf = ({ issueId, threadId }: DraftOwner) => (threadId ? `${issueId}~${threadId}` : issueId);

const keyOf = (owner: DraftOwner) => `${PREFIX}${owner.userId}:${owner.workspaceId}:${boxOf(owner)}`;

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
  `${PENDING_PREFIX}${owner.userId}:${owner.workspaceId}:${boxOf(owner)}:${commentId}`;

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

/** The threads of this issue whose reply box keeps a draft or a pending post. `owner` is the issue's own box. */
export function threadsWithText({ userId, workspaceId, issueId }: DraftOwner): string[] {
  const starts = [PREFIX, PENDING_PREFIX].map((prefix) => `${prefix}${userId}:${workspaceId}:${issueId}~`);
  try {
    const threads = new Set<string>();
    for (const key of Object.keys(window.localStorage)) {
      const start = starts.find((candidate) => key.startsWith(candidate));
      // A pending post's key goes on with the comment's ID.
      if (start) threads.add(key.slice(start.length).split(':', 1)[0] as string);
    }
    return [...threads];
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

const returnedKey = (owner: DraftOwner) => `${RETURNED_PREFIX}${owner.userId}:${owner.workspaceId}:${boxOf(owner)}`;

/**
 * Tells the other tabs that a refused text is back in the draft, so their boxes can say why it reappeared. Nothing
 * stays stored: the `storage` event is the message.
 */
export function announceReturnedText(owner: DraftOwner): void {
  try {
    window.localStorage.setItem(returnedKey(owner), '1');
    window.localStorage.removeItem(returnedKey(owner));
  } catch {
    // Blocked or full: there is no shared draft either.
  }
}

/** What other tabs do with the issue's comment box. */
type OtherTabs = {
  /** The draft changed: typed, posted (`''`) or taken back there. */
  draft: (text: string) => void;
  /** A comment was posted there, and may still be refused. */
  posted: () => void;
  /** A refused text came back into the draft there. */
  returned: () => void;
};

/** Calls `tabs` as other tabs change what is stored for this issue. Returns a function that stops it. */
export function followOtherTabs(owner: DraftOwner, tabs: OtherTabs): () => void {
  const heard = ({ key, newValue }: StorageEvent) => {
    // Read again rather than take the event's value: a later write may have passed it.
    if (key === keyOf(owner)) tabs.draft(readCommentDraft(owner));
    else if (newValue === null) return;
    else if (key === returnedKey(owner)) tabs.returned();
    else if (key?.startsWith(pendingKey(owner, ''))) tabs.posted();
  };
  window.addEventListener('storage', heard);
  return () => window.removeEventListener('storage', heard);
}

/**
 * Removes every draft and pending post of every person (sign-out). Those of a person in a workspace named by `keep`
 * stay.
 */
export function clearCommentDrafts(keep: readonly Pick<DraftOwner, 'userId' | 'workspaceId'>[] = []): void {
  try {
    for (const key of Object.keys(window.localStorage)) {
      const prefix = [PREFIX, PENDING_PREFIX, RETURNED_PREFIX].find((candidate) => key.startsWith(candidate));
      if (!prefix) continue;
      if (keep.some(({ userId, workspaceId }) => key.startsWith(`${prefix}${userId}:${workspaceId}:`))) continue;
      window.localStorage.removeItem(key);
    }
  } catch {
    // Storage blocked: there is no draft to forget.
  }
}
