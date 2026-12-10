'use client';

import { IconLogout } from '@tabler/icons-react';
import { useState } from 'react';
import { prepareSignOut, signOut } from '../lib/auth/sign-out';
import { safeReportError } from '../lib/report-error';
import { useSyncEngine } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { ConfirmDialog } from './confirm-dialog';
import { SidebarItem } from './sidebar-item';

const unsentText = (count: number) => (count === 1 ? '1 change has' : `${count} changes have`);

/**
 * "Sign out" (F21). Online, the queue is sent first. When nothing would be lost, the person is signed out at once:
 * the whole local copy is deleted, the session ends and sign-in opens. When changes are still unsent (offline, or
 * the push didn't get through) a destructive dialog says they will be lost and asks to confirm; Cancel keeps
 * everything.
 *
 * Temporary entry at the foot of the sidebar: #91 moves it into the workspace menu, last, behind a divider.
 */
type Props = {
  /** For tests. Sends the queue and counts what would be lost (`prepareSignOut`). */
  prepare?: typeof prepareSignOut;
  /** For tests. Deletes the local copy, ends the session and opens sign-in (`signOut`). */
  perform?: typeof signOut;
};

export function SignOutItem({ prepare = prepareSignOut, perform = signOut }: Props) {
  const engine = useSyncEngine();
  const [unsent, setUnsent] = useState<number | null>(null);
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
      if (count > 0) setUnsent(count);
      else await run();
    } catch {
      // `run` told the person.
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SidebarItem icon={IconLogout} label="Sign out" onClick={start} />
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
            {unsentText(unsent)} not reached the server yet. Signing out deletes them together with the local copies on
            this browser, and they can’t be recovered.
          </>
        )}
      </ConfirmDialog>
    </>
  );
}
