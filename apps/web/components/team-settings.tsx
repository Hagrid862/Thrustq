'use client';

import { IconDots, IconPlus, IconUserMinus } from '@tabler/icons-react';
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { NEEDS_CONNECTION_TEXT, roleLabel } from '../lib/members';
import { safeReportError } from '../lib/report-error';
import {
  personLabel,
  useRow,
  useStoreStatus,
  useTeamMembers,
  useWorkspaceMembers,
  useWorkspaceRole,
} from '../lib/store';
import type { MutationHandle } from '../lib/sync';
import { useSyncEngine, useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { addablePeople, renameTeam, renameTeamMessage, teamFailureText } from '../lib/team/team-settings';
import { toast } from '../lib/toast';
import { Avatar } from './avatar';
import { Button } from './button';
import { IconButton } from './icon-button';
import { DropdownMenu } from './menu';
import { Picker, type PickerItem } from './picker';
import { RemoveTeamMemberDialog } from './remove-team-member-dialog';
import { RenameForm } from './rename-form';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { ShellPlaceholder } from './shell-placeholder';
import { Tooltip } from './tooltip';

const TITLE = 'Team settings';

type Props = {
  /** The team in the address. */
  teamId: string;
};

/**
 * Team settings (F4, F15, #180), `[TEAM-SETTINGS]`: rename the team and manage its members, owners only. The entry is
 * the owner's settings icon next to the team in the sidebar; the page checks the role again, so a member who opens the
 * address gets the same Not found as for a page that doesn't exist (D3), as does an owner for a team that isn't in the
 * local copy, once the copy has had its first pull. Until the role is known the skeleton shows: a missing role is not
 * yet "not an owner".
 */
export function TeamSettings({ teamId }: Props) {
  const identity = useSyncIdentity();
  const status = useStoreStatus();
  const sync = useSyncStatus();
  const role = useWorkspaceRole(identity?.userId);
  const team = useRow('team', teamId);

  if (!identity || status !== 'ready') return <ShellPlaceholder title={TITLE} />;
  if (role === 'owner') {
    if (team)
      return <TeamSettingsPage key={teamId} workspaceId={identity.workspaceId} teamId={teamId} name={team.name} />;
    return sync.hasCopy ? <ShellNotFound /> : <ShellPlaceholder title={TITLE} />;
  }
  // A member, or someone with no current membership in a copy that has had its first pull (a row missing from it is
  // then really missing). Before that pull the role may still be on its way.
  if (role !== null || sync.hasCopy) return <ShellNotFound />;
  return <ShellPlaceholder title={TITLE} />;
}

type Removal = { userId: string; returnFocus: RefObject<HTMLElement | null> };

function TeamSettingsPage({ workspaceId, teamId, name }: { workspaceId: string; teamId: string; name: string }) {
  const engine = useSyncEngine();
  const sync = useSyncStatus();
  const identity = useSyncIdentity();
  const people = useWorkspaceMembers(workspaceId);
  const teamUsers = useTeamMembers(teamId);
  const [removal, setRemoval] = useState<Removal | null>(null);
  /** The person whose removal was confirmed and has no answer yet. */
  const removalInFlight = useRef<string | null>(null);

  const stopped = sync.stopped !== null;
  const offline = sync.state === 'offline';
  const online = engine !== null && !stopped && !offline;
  const unavailable = online ? null : NEEDS_CONNECTION_TEXT;

  const memberIds = useMemo(() => new Set(teamUsers.map((user) => user.id)), [teamUsers]);
  const members = useMemo(() => people.filter((person) => memberIds.has(person.user.id)), [people, memberIds]);
  /** People whose add the server applied and whose row the pull has not brought yet: not offered again. */
  const [justAdded, setJustAdded] = useState<ReadonlySet<string>>(new Set());
  const addable = useMemo(
    () => addablePeople(people, new Set([...memberIds, ...justAdded])),
    [people, memberIds, justAdded],
  );

  // What the page knew last, for `add`, which finishes after an await.
  const memberIdsNow = useRef(memberIds);
  useEffect(() => {
    memberIdsNow.current = memberIds;
  }, [memberIds]);

  // The pull brought the row: it takes over, so a later removal makes the person addable again.
  useEffect(() => {
    setJustAdded((current) => {
      const next = new Set([...current].filter((userId) => !memberIds.has(userId)));
      return next.size === current.size ? current : next;
    });
  }, [memberIds]);

  /** Sends an online mutation and waits for its fate; the text of a failure, or `null` when it was applied. */
  const run = async (
    personName: string,
    action: 'add' | 'remove',
    mutation: () => Promise<MutationHandle>,
  ): Promise<string | null> => {
    try {
      const handle = await mutation();
      return teamFailureText(await handle.settled, personName, action);
    } catch (error) {
      safeReportError(error);
      return teamFailureText({ status: 'dropped' }, personName, action);
    }
  };

  const add = async (userId: string) => {
    if (!engine) return;
    const person = people.find((p) => p.user.id === userId);
    const personName = person ? personLabel(person.user) : 'The person';
    const failure = await run(personName, 'add', () =>
      engine.mutate('team_member.add', { team_id: teamId, user_id: userId }),
    );
    // Unless the pull brought the row first (the outcome settled after it): then there is nothing left to hide, and an
    // id kept here would hide the person for good once they are removed.
    if (!failure)
      setJustAdded((current) => (memberIdsNow.current.has(userId) ? current : new Set(current).add(userId)));
    toast(failure ?? `${personName} was added to ${name}.`);
  };

  const remove = async (userId: string, personName: string) => {
    if (!engine) throw new Error('Sync is not running');
    removalInFlight.current = userId;
    const failure = await run(personName, 'remove', () =>
      engine.mutate('team_member.remove', { team_id: teamId, user_id: userId }),
    ).finally(() => {
      if (removalInFlight.current === userId) removalInFlight.current = null;
    });
    if (failure) {
      toast(failure);
      throw new Error(failure);
    }
    toast(`${personName} was removed from ${name}.`);
  };

  // The connection dropped, or sync stopped, after Confirm: the answer may take as long as the outage (or never come,
  // `settled` doesn't resolve once the engine stops) and the dialog ignores Esc while it waits, so it is closed instead
  // of trapping the person. Offline, the removal is queued and goes out when the connection is back.
  useEffect(() => {
    if (!(offline || stopped) || !removal || removalInFlight.current !== removal.userId) return;
    const person = people.find((p) => p.user.id === removal.userId);
    const personName = person ? personLabel(person.user) : 'The person';
    removal.returnFocus.current?.focus();
    setRemoval(null);
    toast(
      stopped
        ? `Sync stopped. The removal of ${personName} was not sent.`
        : `${personName} will be removed when the connection is back.`,
    );
  }, [offline, stopped, removal, people]);

  const removing = removal && people.find((person) => person.user.id === removal.userId);

  return (
    <>
      <ShellHeader title={TITLE} />
      <ShellContent>
        <RenameForm
          label="Team name"
          hint="Shown in the sidebar. The prefix of the Triage project stays the same."
          name={name}
          rename={(value) => (engine ? renameTeam(engine, teamId, value) : Promise.resolve({ kind: 'failed' }))}
          message={renameTeamMessage}
          renamedToast="Team renamed"
        />
        <section aria-labelledby="team-members-heading" className="flex flex-col gap-8 px-24 pb-24">
          <div className="flex h-44 items-center justify-between gap-12 border-border-default border-t pt-16">
            <h2 id="team-members-heading" className="text-section text-text-primary">
              Members
            </h2>
            <AddMemberButton people={addable} unavailable={unavailable} onAdd={(userId) => void add(userId)} />
          </div>
          {members.length === 0 ? (
            <p className="px-12 text-body text-text-tertiary">No one is in this team yet.</p>
          ) : (
            <ul aria-label="Team members" className="-mx-12 flex flex-col">
              {members.map((person) => (
                <TeamMemberRow
                  key={person.user.id}
                  user={person.user}
                  role={person.membership.role}
                  isYou={person.user.id === identity?.userId}
                  unavailable={unavailable}
                  onRemove={(returnFocus) => setRemoval({ userId: person.user.id, returnFocus })}
                />
              ))}
            </ul>
          )}
        </section>
      </ShellContent>
      {removal && removing && (
        <RemoveTeamMemberDialog
          key={removal.userId}
          teamId={teamId}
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

/**
 * "Add member": a picker of the workspace's current members who are not in the team. Adding needs a connection
 * (ADR 0002): offline the button stays focusable but `aria-disabled`, with the reason in a tooltip, and doesn't open.
 */
function AddMemberButton({
  people,
  unavailable,
  onAdd,
}: {
  people: ReturnType<typeof addablePeople>;
  unavailable: string | null;
  onAdd: (userId: string) => void;
}) {
  const items: PickerItem[] = people.map((person) => ({
    value: person.user.id,
    label: personLabel(person.user),
    leading: <Avatar name={personLabel(person.user)} userId={person.user.id} size={16} />,
    keywords: [person.user.email],
  }));

  if (unavailable) {
    return (
      <Tooltip label={unavailable}>
        <Button size="small" icon={IconPlus} aria-disabled aria-haspopup="listbox">
          Add member
        </Button>
      </Tooltip>
    );
  }
  return (
    <Picker
      label="Add member"
      placeholder="Find a person…"
      items={items}
      value={null}
      onValueChange={(value) => {
        if (value) onAdd(value);
      }}
      trigger={
        <Button size="small" icon={IconPlus}>
          Add member
        </Button>
      }
    />
  );
}

/**
 * `member/row` (components.md): 44 px, the avatar, the name over nothing but the email beside it, the person's role in
 * the workspace as text, and "⋯" with Remove in the danger tone. Offline the item is disabled with "Needs a
 * connection".
 */
function TeamMemberRow({
  user,
  role,
  isYou,
  unavailable,
  onRemove,
}: {
  user: Parameters<typeof personLabel>[0] & { id: string };
  role: keyof typeof roleLabel;
  isYou: boolean;
  unavailable: string | null;
  onRemove: (returnFocus: RefObject<HTMLElement | null>) => void;
}) {
  const moreRef = useRef<HTMLButtonElement>(null);
  const name = personLabel(user);
  const named = Boolean(user.name?.trim());

  return (
    <li className="flex h-44 items-center gap-12 rounded-6 px-12 hover:bg-surface-hover">
      <Avatar name={name} userId={user.id} size={20} />
      <div className="flex min-w-0 flex-1 items-baseline gap-8">
        <span className="min-w-0 truncate text-body text-text-primary">{name}</span>
        {isYou && <span className="shrink-0 text-small text-text-tertiary">(you)</span>}
        {named && <span className="min-w-0 truncate text-small text-text-tertiary">{user.email}</span>}
      </div>
      <span className="shrink-0 text-small text-text-secondary">{roleLabel[role]}</span>
      <DropdownMenu
        label={`Actions for ${name}`}
        align="end"
        items={[
          {
            id: 'remove',
            label: `Remove ${name}`,
            icon: IconUserMinus,
            tone: 'danger',
            disabled: unavailable !== null,
            disabledReason: unavailable ?? undefined,
            onSelect: () => onRemove(moreRef),
          },
        ]}
        trigger={<IconButton ref={moreRef} icon={IconDots} label={`More for ${name}`} size="small" />}
      />
    </li>
  );
}
