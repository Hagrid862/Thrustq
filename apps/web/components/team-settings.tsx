'use client';

import { isWorkspaceAdmin } from '@thrustq/shared';
import { useParams } from 'next/navigation';
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { safeReportError } from '../lib/report-error';
import { routes } from '../lib/routes';
import {
  personLabel,
  useRow,
  useStoreStatus,
  useTeamMembers,
  useWorkspaceMembers,
  useWorkspaceRole,
} from '../lib/store';
import type { MutationHandle } from '../lib/sync';
import { useConnectionGuard, useSyncEngine, useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { addablePeople, renameTeam, renameTeamMessage, teamFailureText } from '../lib/team/team-settings';
import { toast } from '../lib/toast';
import { useFocusAfterRemoval } from '../lib/use-focus-after-removal';
import { RemoveTeamMemberDialog } from './remove-team-member-dialog';
import { RenameForm } from './rename-form';
import { sectionHeading } from './section-heading';
import { SettingsBreadcrumb } from './settings-breadcrumb';
import { SettingsLayout, settingsSection } from './settings-layout';
import { AddMemberButton, SettingsMemberRow } from './settings-members';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { ShellPlaceholder } from './shell-placeholder';
import { TeamAccessSettings } from './team-access-settings';
import { TeamCycleSettings } from './team-cycle-settings';
import { TeamEstimateSettings } from './team-estimate-settings';
import { TeamGitAutomation } from './team-git-automation';
import { TeamLifecycleSettings } from './team-lifecycle-settings';
import { TeamStatusSettings } from './team-status-settings';
import { TeamTriageSettings } from './team-triage-settings';

const TITLE = 'Team settings';

/** The page's sections, as its own navigation lists them. */
const SECTIONS = [
  { id: 'team-general', label: 'General' },
  { id: 'team-members', label: 'Members' },
  { id: 'team-access', label: 'Access' },
  { id: 'team-statuses', label: 'Statuses' },
  { id: 'team-triage', label: 'Triage and SLA' },
  { id: 'team-cycles', label: 'Cycles' },
  { id: 'team-estimates', label: 'Estimates' },
  { id: 'team-old-issues', label: 'Old issues' },
];
const GIT_SECTION = { id: 'team-git', label: 'Pull request automations' };

type Props = {
  /** The team in the address. */
  teamId: string;
};

/**
 * Team settings (F4, F15, #180, #426), `[TEAM-SETTINGS]`: rename the team, manage its members and set its cycles, for owners and admins (#715). The entry
 * is their settings icon next to the team in the sidebar; the page checks the role again, so a member who opens the
 * address gets the same Not found as for a page that doesn't exist (D3), as do they for a team that isn't in the
 * local copy, once the copy has had its first pull. Until the role is known the skeleton shows: a missing role is not
 * yet "not an admin".
 */
export function TeamSettings({ teamId }: Props) {
  const identity = useSyncIdentity();
  const status = useStoreStatus();
  const sync = useSyncStatus();
  const role = useWorkspaceRole(identity?.userId);
  const team = useRow('team', teamId);

  if (!identity || status !== 'ready') return <ShellPlaceholder title={TITLE} />;
  if (isWorkspaceAdmin(role)) {
    if (team)
      return (
        <TeamSettingsPage
          key={teamId}
          workspaceId={identity.workspaceId}
          teamId={teamId}
          name={team.name}
          owner={role === 'owner'}
        />
      );
    return sync.hasCopy ? <ShellNotFound /> : <ShellPlaceholder title={TITLE} />;
  }
  // A member, or someone with no current membership in a copy that has had its first pull (a row missing from it is
  // then really missing). Before that pull the role may still be on its way.
  if (role !== null || sync.hasCopy) return <ShellNotFound />;
  return <ShellPlaceholder title={TITLE} />;
}

type Removal = { userId: string; returnFocus: RefObject<HTMLElement | null> };

function TeamSettingsPage({
  workspaceId,
  teamId,
  name,
  owner,
}: {
  workspaceId: string;
  teamId: string;
  name: string;
  /** Git automation is the owners' alone: it holds what answers to GitHub and GitLab. */
  owner: boolean;
}) {
  const engine = useSyncEngine();
  const sync = useSyncStatus();
  const identity = useSyncIdentity();
  const workspace = useParams<{ workspace?: string }>()?.workspace;
  const people = useWorkspaceMembers(workspaceId);
  const teamUsers = useTeamMembers(teamId);
  const [removal, setRemoval] = useState<Removal | null>(null);
  /** The person whose removal was confirmed and has no answer yet. */
  const removalInFlight = useRef<string | null>(null);

  const stopped = sync.stopped !== null;
  const guard = useConnectionGuard();
  const { online } = guard;
  const offline = !online && !stopped;
  const unavailable = guard.unavailable ?? null;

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
  const rows = useFocusAfterRemoval(members.map((person) => person.user.id));

  return (
    <>
      <ShellHeader
        title={<SettingsBreadcrumb href={workspace ? routes.team(workspace, teamId) : null} name={name} page={TITLE} />}
      />
      <ShellContent>
        <SettingsLayout sectionsTitle="Team" sections={owner ? [...SECTIONS, GIT_SECTION] : SECTIONS}>
          <div id="team-general" className={settingsSection}>
            <h2 className={sectionHeading}>General</h2>
            <RenameForm
              label="Team name"
              hint="Shown in the sidebar. The prefix of the Triage project stays the same."
              name={name}
              rename={(value) => (engine ? renameTeam(engine, teamId, value) : Promise.resolve({ kind: 'failed' }))}
              message={renameTeamMessage}
              renamedToast="Team renamed"
            />
          </div>
          <section id="team-members" aria-labelledby="team-members-heading" className={cx(settingsSection, 'gap-8')}>
            <div className="flex items-center justify-between gap-12">
              <h2 ref={rows.headingRef} tabIndex={-1} id="team-members-heading" className={sectionHeading}>
                Members
              </h2>
              <AddMemberButton
                people={addable.map((person) => person.user)}
                unavailable={unavailable}
                onAdd={(userId) => void add(userId)}
              />
            </div>
            {members.length === 0 ? (
              <p className="text-body text-text-tertiary">No one is in this team yet.</p>
            ) : (
              <ul aria-label="Team members" onFocus={rows.onFocus} onBlur={rows.onBlur} className="-mx-8 flex flex-col">
                {members.map((person) => (
                  <SettingsMemberRow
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
          <div id="team-access">
            <TeamAccessSettings teamId={teamId} />
          </div>
          <div id="team-statuses">
            <TeamStatusSettings teamId={teamId} />
          </div>
          <div id="team-triage">
            <TeamTriageSettings teamId={teamId} />
          </div>
          <div id="team-cycles">
            <TeamCycleSettings teamId={teamId} />
          </div>
          <div id="team-estimates">
            <TeamEstimateSettings teamId={teamId} />
          </div>
          <div id="team-old-issues">
            <TeamLifecycleSettings teamId={teamId} />
          </div>
          {owner && (
            <div id="team-git">
              <TeamGitAutomation teamId={teamId} />
            </div>
          )}
        </SettingsLayout>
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
