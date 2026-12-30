/**
 * What this browser keeps of anyone but the person the session names (sync-protocol.md, decision 57): their local
 * databases with the queues and description drafts, their identity hints, comment drafts, kept forms, recently viewed
 * issues, the order of their last list, where "Back to app" leads, the dashboard an older version kept and the hashes of quick texts. The same for
 * a workspace the person is no longer in; what belongs to their other workspaces stays (#716). Call it only with what
 * `GET /api/auth/me` answered.
 */
import { forgetLegacyDashboards } from '../insights/dashboard';
import { clearCommentDrafts } from '../issue/comment-drafts';
import { clearRecentIssues } from '../issue/recent';
import { clearTrails } from '../issue/trail';
import { clearKeptForms } from '../kept-forms';
import { countUnsentChanges, deleteAllLocalDatabases } from '../local-db';
import { forgetQuick } from '../markdown/quick';
import { safeReportError } from '../report-error';
import { forgetRecentSearches } from '../search/recent';
import { clearAppPages } from '../settings/return';
import {
  clearIdentityHints,
  identityHints,
  type RememberedWorkspace,
  rememberWorkspaces,
  signInMark,
  whileNobodySignsIn,
  workspacesOf,
} from '../sync/identity-hint';
import { toast } from '../toast';

const DISCARDED_KEY = 'thrustq:discarded-unsent';

/** `workspaceIds`: every workspace the person is in, none for a person in none. */
export type Confirmed = { userId: string; workspaceIds: readonly string[] };

/**
 * `stale` says that someone signed in since `confirmed` was asked for: it is asked before anything goes. No sign-in of
 * this browser runs while something is being deleted (`whileNobodySignsIn`).
 */
export function forgetOthers(confirmed: Confirmed, stale = () => false): Promise<void> {
  return whileNobodySignsIn(() => forget(confirmed, stale));
}

async function forget({ userId, workspaceIds }: Confirmed, stale: () => boolean): Promise<void> {
  if (stale()) return;
  const own = workspaceIds.map((workspaceId) => ({ userId, workspaceId }));
  const ids = new Set(workspaceIds);
  const kept = (other: { userId: string; workspaceId: string }) =>
    other.userId === userId && ids.has(other.workspaceId);
  // Hints and drafts first: they need no database, and another tab hears of the hint at once.
  clearIdentityHints(kept);
  clearCommentDrafts(own);
  forgetRecentSearches(own);
  forgetLegacyDashboards(own);
  clearKeptForms(own);
  clearRecentIssues(own);
  clearTrails(own);
  clearAppPages(userId);
  forgetQuick(own);
  if (typeof indexedDB === 'undefined') return;
  // Only the person's own: they are told. Nothing about someone else's is shown to them.
  // A count that fails must not keep the data on disk.
  const lost = await countUnsentChanges((database) => database.userId === userId && !kept(database)).catch(() => 0);
  if (stale()) return;
  noteDiscarded(lost);
  await deleteAllLocalDatabases(kept);
}

/** How often an answer that was overtaken on its way is asked for again. */
const ASKS = 3;

/**
 * Asks who is signed in (`GET /api/auth/me`, sent by `ask`) and, on a whole answer, forgets everyone else before it
 * answers. Every place that asks goes through this. An answer that is old by the time it is here (someone signed in, or
 * another tab confirmed someone else) deletes nothing and isn't returned: it is asked for again.
 */
export async function askAndForgetOthers<
  T extends {
    user: { id: string };
    workspace?: RememberedWorkspace | null;
    workspaces: readonly RememberedWorkspace[];
    canCreateWorkspace: boolean;
  },
>(ask: () => Promise<T>): Promise<T> {
  for (let asked = 0; asked < ASKS; asked++) {
    const before = new Set(identityHints().map((hint) => hint.userId));
    const mark = signInMark();
    const me = await ask();
    // Only a whole answer deletes anything: a missing `workspaces` is not "in no workspace".
    if (!me?.user) return me;
    if (!Array.isArray(me.workspaces)) return { ...me, workspaces: workspacesOf(me) };
    const { id } = me.user;
    const overtaken = () =>
      signInMark() !== mark || identityHints().some((hint) => hint.userId !== id && !before.has(hint.userId));
    if (overtaken()) continue;
    const workspaceIds = me.workspaces.map((workspace) => workspace.id);
    await forgetOthers({ userId: id, workspaceIds }, overtaken).catch(safeReportError);
    // And again: forgetting takes a while.
    if (overtaken()) continue;
    rememberWorkspaces({ userId: id, workspaces: [...me.workspaces], canCreate: me.canCreateWorkspace });
    return me;
  }
  throw new Error('Who is signed in kept changing while it was asked');
}

/** Remembers, across the page loads that follow, that changes of the person were deleted unsent. */
export function noteDiscarded(count: number): void {
  if (count === 0) return;
  try {
    sessionStorage.setItem(DISCARDED_KEY, String(count));
  } catch {
    // Storage blocked: the person isn't told.
  }
}

/** How many unsent changes were deleted and not yet reported, and forgets it. */
export function takeDiscarded(): number {
  try {
    const count = Number(sessionStorage.getItem(DISCARDED_KEY) ?? 0);
    sessionStorage.removeItem(DISCARDED_KEY);
    return count;
  } catch {
    return 0;
  }
}

export const discardedText = (count: number): string =>
  `${count === 1 ? '1 change' : `${count} changes`} had not reached the server and could not be kept: you no longer have access to that workspace.`;

/**
 * Tells a person who is in a workspace, once, of changes of theirs that were deleted unsent (decision 57). Someone in
 * none is told on the start page.
 */
export function tellDiscarded(): void {
  const count = takeDiscarded();
  if (count > 0) toast(discardedText(count), { kind: 'rollback' });
}
