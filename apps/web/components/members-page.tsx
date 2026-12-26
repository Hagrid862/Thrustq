'use client';

import { IconPlus, IconUsers } from '@tabler/icons-react';
import { isWorkspaceAdmin } from '@thrustq/shared';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { useInviteScope } from '../lib/invitation/scope';
import { failureText, matchingPeople, soleOwnerId, type WorkspaceRole } from '../lib/members';
import { safeReportError } from '../lib/report-error';
import { personLabel, useStoreStatus, useWorkspaceMembers, useWorkspaceRole } from '../lib/store';
import type { MutationHandle } from '../lib/sync';
import { useConnectionGuard, useSyncEngine, useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { useFocusAfterRemoval } from '../lib/use-focus-after-removal';
import { Button } from './button';
import { EmptyBody } from './empty-state';
import { HeaderButton } from './header-button';
import { LazyInviteDialog } from './lazy-invite-dialog';
import { listHeadClass } from './list-head';
import { memberColumns } from './member-columns';
import { MemberRow } from './member-row';
import { MemberSearch } from './member-search';
import { PendingInvitations } from './pending-invitations';
import { RemoveMemberDialog } from './remove-member-dialog';
import { sectionHeading } from './section-heading';
import { SettingsLayout, settingsSurface } from './settings-layout';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { SkeletonList } from './skeleton-list';

type Removal = { userId: string; returnFocus: RefObject<HTMLElement | null> };

/** "Invite" in the header, for owners and admins: the same dialog as the sidebar's "Invite people". */
function InviteButton({ place = 'header' }: { place?: 'header' | 'banner' }) {
  const scope = useInviteScope();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const Invite = place === 'header' ? HeaderButton : Button;
  return (
    <>
      <Invite
        variant={place === 'header' ? 'primary' : 'secondary'}
        ref={button}
        icon={IconPlus}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {place === 'header' ? 'Invite' : 'Invite people'}
      </Invite>
      <LazyInviteDialog open={open} onOpenChange={setOpen} scope={scope} returnFocus={button} />
    </>
  );
}

/**
 * The workspace members page, `[WS-MEMBERS]` (F15, #95), opened from the workspace menu. The list is the synced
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
  const rows = useFocusAfterRemoval(shown.map((person) => person.user.id));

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
    if (!(offline || stopped) || !removal || removalInFlight.current !== removal.userId) return;
    const person = people.find((p) => p.user.id === removal.userId);
    const name = person ? personLabel(person.user) : 'The person';
    removal.returnFocus.current?.focus();
    setRemoval(null);
    toast(
      stopped
        ? `Sync stopped. The removal of ${name} was not sent.`
        : `${name} will be removed when the connection is back.`,
    );
  }, [offline, stopped, removal, people]);

  const removing = removal && people.find((person) => person.user.id === removal.userId);

  return (
    <>
      <ShellHeader
        title="Members"
        views={
          people.length > 0 && (
            <span className="shrink-0 text-small text-text-tertiary tabular-nums max-md:hidden">
              {people.length} {people.length === 1 ? 'member' : 'members'}
            </span>
          )
        }
        actions={manages ? <InviteButton /> : undefined}
      />
      <ShellContent>
        <SettingsLayout page="members">
          {storeStatus === 'loading' || !identity ? (
            <SkeletonList />
          ) : (
            <>
              <div className={cx(settingsSurface, 'flex flex-col gap-4 p-8')}>
                <h2 className={cx(sectionHeading, 'px-8 pt-8 pb-4')}>Members</h2>
                <MemberSearch query={query} onQueryChange={setQuery} found={shown.length} />
                {/* Seen only: every row says these words itself. */}
                {shown.length > 0 && (
                  <div
                    aria-hidden
                    className={cx(listHeadClass, 'flex items-center gap-12 rounded-8 px-8 max-md:hidden')}
                  >
                    {/* The avatar's room and its gap, then the name. */}
                    <span className="flex min-w-0 flex-1 gap-12">
                      <span className="w-270 shrink-0 pl-30">Name</span>
                      <span>Email</span>
                    </span>
                    <span className={memberColumns.role}>
                      <span className="px-8">Role</span>
                    </span>
                    {manages && <span className="w-24 shrink-0" />}
                  </div>
                )}
                <ul
                  aria-label="Members"
                  onFocus={rows.onFocus}
                  onBlur={rows.onBlur}
                  // `member/row` is padded 12; here it takes the 16 of every list row.
                  className="flex flex-col gap-2"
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
                        onRemove={(returnFocus) => setRemoval({ userId, returnFocus })}
                      />
                    );
                  })}
                </ul>
              </div>
              {manages && people.length === 1 && (
                <EmptyBody
                  compact
                  icon={IconUsers}
                  sentence="It's only you so far"
                  hint="Invite the people you work with."
                >
                  <InviteButton place="banner" />
                </EmptyBody>
              )}
            </>
          )}
          <PendingInvitations manages={manages} />
        </SettingsLayout>
      </ShellContent>
      {removal && removing && (
        <RemoveMemberDialog
          key={removal.userId}
          workspaceId={workspaceId}
          userId={removal.userId}
          name={personLabel(removing.user)}
          online={online}
          returnFocus={removal.returnFocus}
          onConfirm={() => remove(removal.userId, personLabel(removing.user))}
          onClose={() => setRemoval(null)}
        />
      )}
    </>
  );
}
