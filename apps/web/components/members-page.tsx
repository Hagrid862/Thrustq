'use client';

import { isWorkspaceAdmin } from '@thrustq/shared';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { useListMotion } from '../lib/list/use-list-motion';
import { failureText, matchingPeople, soleOwnerId, type WorkspaceRole } from '../lib/members';
import { safeReportError } from '../lib/report-error';
import { personLabel, useStoreStatus, useWorkspaceMembers, useWorkspaceRole } from '../lib/store';
import type { MutationHandle } from '../lib/sync';
import { useConnectionGuard, useSyncEngine, useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { useFocusAfterRemoval } from '../lib/use-focus-after-removal';
import { InviteButton } from './invite-button';
import { ListHeading } from './list-heading';
import { MemberRow } from './member-row';
import { MemberSearch } from './member-search';
import { PendingInvitations } from './pending-invitations';
import { RemoveMemberDialog } from './remove-member-dialog';
import { SettingsColumns, SettingsPageColumn } from './settings-page';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { SkeletonList } from './skeleton-list';

type Removal = {
  userId: string;
  returnFocus: RefObject<HTMLElement | null>;
  /** Kept for the dialog while it closes, when the person may be gone already. */
  name: string;
  /** Which opening this is: each asks for the impact again. */
  asked: number;
  open: boolean;
};

/**
 * The workspace members page, `[WS-MEMBERS]` (F15, #95), in the list of settings. The list is the synced
 * `workspace_member` and `user` rows, so it shows at once and offline. An owner or admin changes a role from the role button or
 * "⋯" and removes someone behind the impact dialog; both are online mutations, so offline they are disabled with
 * "Needs a connection" and the row shows the new role only after the server applied it. The last owner can be neither
 * demoted nor removed (D10): that is read from the synced rows, the server refuses it too. A member sees the same list
 * read-only. Admins (#715) manage it like owners, except for owners. Both also see the pending invitations below the list
 * (#98).
 */
export function MembersPage() {
  const identity = useSyncIdentity();
  const engine = useSyncEngine();
  const sync = useSyncStatus();
  const storeStatus = useStoreStatus();
  const workspaceId = identity?.workspaceId ?? '';
  const people = useWorkspaceMembers(workspaceId);
  const viewerRole = useWorkspaceRole(identity?.userId);
  const [pending, setPending] = useState<Record<string, WorkspaceRole>>({});
  const [removal, setRemoval] = useState<Removal | null>(null);
  const openings = useRef(0);
  const closeRemoval = () => setRemoval((current) => current && { ...current, open: false });
  /** The person whose removal was confirmed and has no answer yet. */
  const removalInFlight = useRef<string | null>(null);

  const manages = isWorkspaceAdmin(viewerRole);
  const guard = useConnectionGuard();
  const { online } = guard;
  const offline = !online && sync.stopped === null;
  const unavailable = guard.unavailable ?? null;
  const soleOwner = soleOwnerId(people);
  const [query, setQuery] = useState('');
  const shown = matchingPeople(people, query);
  const shownIds = shown.map((person) => person.user.id);
  const rows = useFocusAfterRemoval(shownIds);
  const list = useRef<HTMLUListElement>(null);
  const loading = storeStatus === 'loading' || !identity;
  useListMotion(list, loading ? null : shownIds);

  // A change shows as made until the server's answer reaches the local copy.
  useEffect(() => {
    setPending((current) => {
      const next = Object.fromEntries(
        Object.entries(current).filter(([userId, role]) => {
          const person = people.find((p) => p.user.id === userId);
          return person && person.membership.role !== role;
        }),
      );
      return Object.keys(next).length === Object.keys(current).length ? current : next;
    });
  }, [people]);

  const clearPending = (userId: string) =>
    setPending((current) => {
      const { [userId]: _gone, ...rest } = current;
      return rest;
    });

  /** Sends an online mutation and waits for its fate; the text of a failure, or `null` when it was applied. */
  const run = async (
    name: string,
    action: 'role' | 'remove',
    mutation: () => Promise<MutationHandle>,
  ): Promise<string | null> => {
    try {
      const handle = await mutation();
      return failureText(await handle.settled, name, action);
    } catch (error) {
      safeReportError(error);
      return failureText({ status: 'dropped' }, name, action);
    }
  };

  const setRole = async (userId: string, name: string, role: WorkspaceRole) => {
    if (!engine) return;
    setPending((current) => ({ ...current, [userId]: role }));
    const failure = await run(name, 'role', () =>
      engine.mutate('workspace_member.set_role', { user_id: userId, role }),
    );
    if (failure) {
      clearPending(userId);
      toast(failure);
    }
  };

  const remove = async (userId: string, name: string) => {
    if (!engine) throw new Error('Sync is not running');
    removalInFlight.current = userId;
    const failure = await run(name, 'remove', () =>
      engine.mutate('workspace_member.remove', { user_id: userId }),
    ).finally(() => {
      if (removalInFlight.current === userId) removalInFlight.current = null;
    });
    if (failure) {
      toast(failure);
      throw new Error(failure);
    }
    toast(`${name} was removed.`);
  };

  // The connection dropped, or sync stopped, after Confirm: the answer may take as long as the outage (or never come,
  // `settled` doesn't resolve once the engine stops) and the dialog ignores Esc while it waits, so it is closed instead
  // of trapping the person. Offline, the removal is queued and goes out when the connection is back.
  const stopped = sync.stopped !== null;
  useEffect(() => {
    if (!(offline || stopped) || !removal?.open || removalInFlight.current !== removal.userId) return;
    removal.returnFocus.current?.focus();
    setRemoval({ ...removal, open: false });
    toast(
      stopped
        ? `Sync stopped. The removal of ${removal.name} was not sent.`
        : `${removal.name} will be removed when the connection is back.`,
    );
  }, [offline, stopped, removal]);

  // Removed by now, here or elsewhere: nothing left to confirm.
  useEffect(() => {
    if (removal?.open && !people.some((person) => person.user.id === removal.userId)) {
      setRemoval({ ...removal, open: false });
    }
  }, [people, removal]);

  return (
    <>
      <ShellHeader title="Members" actions={manages ? <InviteButton /> : undefined} />
      <ShellContent>
        <SettingsPageColumn>
          <SettingsColumns side={<PendingInvitations manages={manages} />}>
            {loading ? (
              <SkeletonList />
            ) : (
              <div className="flex flex-col gap-1">
                <div className="max-w-120 pb-1 max-md:max-w-none">
                  <MemberSearch query={query} onQueryChange={setQuery} found={shown.length} />
                </div>
                <ListHeading title="Members" count={shown.length} />
                <ul
                  ref={list}
                  aria-label="Members"
                  onFocus={rows.onFocus}
                  onBlur={rows.onBlur}
                  className="relative flex flex-col"
                >
                  {shown.map((person) => {
                    const userId = person.user.id;
                    const name = personLabel(person.user);
                    return (
                      <MemberRow
                        key={userId}
                        person={person}
                        role={pending[userId] ?? person.membership.role}
                        isYou={userId === identity.userId}
                        viewerRole={viewerRole}
                        soleOwner={userId === soleOwner}
                        unavailable={unavailable}
                        busy={userId in pending}
                        onSetRole={(role) => void setRole(userId, name, role)}
                        onRemove={(returnFocus) => {
                          openings.current += 1;
                          setRemoval({ userId, returnFocus, name, asked: openings.current, open: true });
                        }}
                      />
                    );
                  })}
                </ul>
              </div>
            )}
          </SettingsColumns>
        </SettingsPageColumn>
      </ShellContent>
      {removal && (
        <RemoveMemberDialog
          key={removal.asked}
          open={removal.open}
          workspaceId={workspaceId}
          userId={removal.userId}
          name={removal.name}
          online={online}
          returnFocus={removal.returnFocus}
          onConfirm={() => remove(removal.userId, removal.name)}
          onClose={closeRemoval}
        />
      )}
    </>
  );
}
