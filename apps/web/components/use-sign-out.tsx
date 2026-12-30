'use client';

import { type ReactNode, useState } from 'react';
import { prepareSignOut, signOut } from '../lib/auth/sign-out';
import { unsentElsewhere, unsentElsewhereText } from '../lib/auth/unsent-elsewhere';
import { countUnsentDrafts } from '../lib/local-db';
import { safeReportError } from '../lib/report-error';
import { useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { ConfirmDialog } from './confirm-dialog';

/** What would be lost, in words. A description draft is not a change waiting to be sent, so it is named apart. */
function unsentText({ total, drafts, elsewhere }: Unsent): string {
  const changes = total - drafts;
  const parts: string[] = [];
  if (changes > 0)
    parts.push(`${changes === 1 ? '1 change has' : `${changes} changes have`} not reached the server yet`);
  if (drafts > 0)
    parts.push(`${drafts === 1 ? '1 description draft has' : `${drafts} description drafts have`} not been saved`);
  const where = unsentElsewhereText(elsewhere);
  return `${parts.join(', and ')}.${where && ` ${where}`}`;
}

/** `total` changes would be lost, `drafts` of them description drafts; `elsewhere` names other workspaces with some. */
type Unsent = { total: number; drafts: number; elsewhere: readonly string[] };

/**
 * "Sign out" (F21). Online, the queue is sent first. When nothing would be lost, the person is signed out at once:
 * the whole local copy is deleted, the session ends and sign-in opens. When changes are still unsent (offline, or
 * the push didn't get through) or a description draft is kept, a destructive dialog says they will be lost and asks
 * to confirm; Cancel keeps everything.
 *
 * A hook, not an item: the entry is in the workspace menu (#91), which closes before it runs, so the dialog can't
 * live inside the menu. The caller shows `dialog` anywhere in its tree and calls `start` from the menu item.
 */
type Options = {
  /** For tests. Sends the queue and counts what would be lost (`prepareSignOut`). */
  prepare?: typeof prepareSignOut;
  /** For tests. Counts the description drafts among those (`countUnsentDrafts`). */
  countDrafts?: typeof countUnsentDrafts;
  /** For tests. Names the other workspaces that hold some of those (`unsentElsewhere`). */
  elsewhere?: typeof unsentElsewhere;
  /** For tests. Deletes the local copy, ends the session and opens sign-in (`signOut`). */
  perform?: typeof signOut;
};

export function useSignOut({
  prepare = prepareSignOut,
  countDrafts = countUnsentDrafts,
  elsewhere = unsentElsewhere,
  perform = signOut,
}: Options = {}): {
  start: () => Promise<void>;
  dialog: ReactNode;
} {
  const engine = useSyncEngine();
  const open = useSyncIdentity()?.workspaceId ?? null;
  const [unsent, setUnsent] = useState<Unsent | null>(null);
  const [busy, setBusy] = useState(false);

  const fail = (error: unknown) => {
    safeReportError(error);
    toast('Couldn’t sign out. Reload the page and try again.');
  };

  /** Signs out. Rejects, with the person told, when the local copy can't be deleted: the dialog then stays open. */
  const run = async () => {
    try {
      await perform(engine);
    } catch (error) {
      fail(error);
      throw error;
    }
  };

  const start = async () => {
    if (busy) return;
    setBusy(true);
    let count: number;
    try {
      count = await prepare(engine);
    } catch (error) {
      // Nothing was counted, so nothing is deleted: the person is told and can try again.
      fail(error);
      setBusy(false);
      return;
    }
    try {
      // Drafts that can't be told apart are counted with the changes: the person is still warned.
      if (count > 0) {
        const drafts = await countDrafts().catch(() => 0);
        setUnsent({ total: count, drafts, elsewhere: await elsewhere(open).catch(() => []) });
      } else await run();
    } catch {
      // `run` told the person.
    } finally {
      setBusy(false);
    }
  };

  const dialog = (
    <ConfirmDialog
      open={unsent !== null}
      onOpenChange={(open) => {
        if (!open) setUnsent(null);
      }}
      title="Sign out and lose unsent changes?"
      tone="danger"
      confirmLabel="Sign out and discard"
      onConfirm={run}
    >
      {unsent !== null && (
        <>
          {unsentText(unsent)} Signing out deletes them together with the local copies on this browser, and they can’t
          be recovered.
        </>
      )}
    </ConfirmDialog>
  );

  return { start, dialog };
}
