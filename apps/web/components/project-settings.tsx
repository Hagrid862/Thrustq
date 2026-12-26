'use client';

import type { SyncRow } from '@thrustq/shared';
import { isWorkspaceAdmin } from '@thrustq/shared';
import { useParams, useRouter } from 'next/navigation';
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { sendOverviewMutation } from '../lib/project/overview';
import {
  addableToProject,
  addProjectMember,
  archiveProject,
  projectFailureText,
  removeProjectMember,
  renameProject,
  renameProjectMessage,
  setProjectAccess,
} from '../lib/project/project-settings';
import { routes } from '../lib/routes';
import {
  personLabel,
  useAssignedIssueCounter,
  useProjectByPrefix,
  useProjectMembers,
  useRow,
  useStoreStatus,
  useTeamMembers,
  useWorkspaceMembers,
  useWorkspaceRole,
} from '../lib/store';
import type { MutationOutcome } from '../lib/sync';
import { useConnectionGuard, useSyncEngine, useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { useFocusAfterRemoval } from '../lib/use-focus-after-removal';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { MakePrivateDialog } from './make-private-dialog';
import { RemoveProjectMemberDialog } from './remove-project-member-dialog';
import { RenameForm } from './rename-form';
import { sectionHeading } from './section-heading';
import { SegmentedControl } from './segmented-control';
import { SettingsBreadcrumb } from './settings-breadcrumb';
import { SettingsLayout, settingsSection } from './settings-layout';
import { AddMemberButton, SettingsMemberRow } from './settings-members';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { ShellPlaceholder } from './shell-placeholder';
import { Tooltip } from './tooltip';

const TITLE = 'Project settings';

const ACCESS_OPTIONS = [
  { value: 'public', label: 'Public' },
  { value: 'private', label: 'Private' },
] as const;

type Props = {
  /** The project's prefix in the address (D15: it never changes). */
  prefix: string;
};

/**
 * Project settings (F5, F15, F20, #182), `[PROJECT-SETTINGS]`: rename the project, read its prefix, change its access
 * and manage the members of a private one, owners only. The entry is the owner's settings icon next to the project in
 * the sidebar; the page checks the role again, so a member who opens the address gets the same Not found as for a
 * page that doesn't exist (D3), as does an owner for a prefix that isn't in the local copy, once the copy has had
 * its first pull. Until the role is known the skeleton shows: a missing role is not yet "not an owner".
 */
export function ProjectSettings({ prefix }: Props) {
  const identity = useSyncIdentity();
  const status = useStoreStatus();
  const sync = useSyncStatus();
  const role = useWorkspaceRole(identity?.userId);
  const project = useProjectByPrefix(prefix, identity?.userId);

  if (!identity || status !== 'ready') return <ShellPlaceholder title={TITLE} />;
  if (isWorkspaceAdmin(role)) {
    if (project) return <ProjectSettingsPage key={project.id} workspaceId={identity.workspaceId} project={project} />;
    return sync.hasCopy ? <ShellNotFound /> : <ShellPlaceholder title={TITLE} />;
  }
  // A member, or someone with no current membership in a copy that has had its first pull (a row missing from it is
  // then really missing). Before that pull the role may still be on its way.
  if (role !== null || sync.hasCopy) return <ShellNotFound />;
  return <ShellPlaceholder title={TITLE} />;
}

/** What is open over the page. */
type Flow =
  | { kind: 'private' }
  | { kind: 'public' }
  | { kind: 'archive' }
  | { kind: 'remove'; userId: string; assignedIssues: number; returnFocus: RefObject<HTMLElement | null> };

function ProjectSettingsPage({ workspaceId, project }: { workspaceId: string; project: SyncRow<'project'> }) {
  const engine = useSyncEngine();
  const router = useRouter();
  const workspace = useParams<{ workspace?: string }>()?.workspace;
  const sync = useSyncStatus();
  const identity = useSyncIdentity();
  const guard = useConnectionGuard();
  const { online } = guard;
  const people = useWorkspaceMembers(workspaceId, { former: true });
  const team = useRow('team', project.team_id);
  const teamUsers = useTeamMembers(project.team_id);
  const members = useProjectMembers(project.id);
  const countAssigned = useAssignedIssueCounter();
  const [flow, setFlow] = useState<Flow | null>(null);
  /** A change that was confirmed and has no answer yet. */
  const inFlight = useRef(false);
  /** Over the access toggle: where focus returns to when a dialog it opened closes. */
  const accessGroup = useRef<HTMLDivElement>(null);
  /** The Archive button: where focus returns to when its dialog is cancelled. */
  const archiveButton = useRef<HTMLButtonElement>(null);
  const toggleFocus = useMemo<RefObject<HTMLElement | null>>(
    () => ({
      get current() {
        return accessGroup.current?.querySelector<HTMLElement>('input[type="radio"]:checked') ?? null;
      },
      set current(_value) {},
    }),
    [],
  );

  const stopped = sync.stopped !== null;
  const offline = !online && !stopped;
  const unavailable = guard.unavailable ?? null;
  const isPrivate = project.access === 'private';
  const triage = team?.default_project_id === project.id;
  const archived = project.archived_at !== null;
  const teamName = team?.name ?? 'the team';

  const memberIds = useMemo(() => new Set(members.map((user) => user.id)), [members]);
  const roleOf = (userId: string) => people.find((person) => person.user.id === userId)?.membership.role ?? 'member';
  const nameOf = (userId: string) => {
    const user = people.find((person) => person.user.id === userId)?.user;
    return user ? personLabel(user) : 'Someone';
  };
  /** People whose add the server applied and whose row the pull has not brought yet: not offered again. */
  const [justAdded, setJustAdded] = useState<ReadonlySet<string>>(new Set());
  const addable = useMemo(
    () => addableToProject(teamUsers, new Set([...memberIds, ...justAdded])),
    [teamUsers, memberIds, justAdded],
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

  // The connection dropped, or sync stopped, after Confirm: the answer may take as long as the outage (or never come,
  // `settled` doesn't resolve once the engine stops) and a dialog ignores Esc while it waits, so it is closed instead
  // of trapping the person. Offline, the change is queued and goes out when the connection is back.
  useEffect(() => {
    if (!(offline || stopped) || !flow || !inFlight.current) return;
    const target = flow.kind === 'remove' ? 'The removal' : 'The change';
    if (flow.kind === 'remove') flow.returnFocus.current?.focus();
    setFlow(null);
    toast(stopped ? `Sync stopped. ${target} was not sent.` : `${target} will be applied when the connection is back.`);
  }, [offline, stopped, flow]);

  /** Runs a change the dialog confirmed; rejects (after telling the person) when it didn't happen. */
  const confirmed = async (
    send: () => Promise<MutationOutcome>,
    name: string,
    action: 'access' | 'add' | 'remove' | 'archive',
    success: string,
  ) => {
    inFlight.current = true;
    try {
      const failure = projectFailureText(await send(), name, action);
      if (failure) {
        toast(failure);
        throw new Error(failure);
      }
      toast(success);
    } finally {
      inFlight.current = false;
    }
  };

  const makePrivate = (memberIdsToKeep: string[]) =>
    confirmed(
      () =>
        engine
          ? setProjectAccess(engine, project.id, { access: 'private', memberIds: memberIdsToKeep })
          : Promise.resolve({ status: 'dropped' }),
      project.name,
      'access',
      `${project.name} is now private.`,
    );

  const makePublic = () =>
    confirmed(
      () =>
        engine ? setProjectAccess(engine, project.id, { access: 'public' }) : Promise.resolve({ status: 'dropped' }),
      project.name,
      'access',
      `${project.name} is now public.`,
    );

  // The project leaves the navigation with the pull that follows the push, and the person leaves its settings: to the
  // team's list, the page that still lists the project's issues (archived projects' issues stay there).
  const archive = async () => {
    await confirmed(
      () => (engine ? archiveProject(engine, project.id) : Promise.resolve({ status: 'dropped' })),
      project.name,
      'archive',
      `${project.name} was archived.`,
    );
    if (workspace) router.push(routes.team(workspace, project.team_id));
  };

  const unarchive = async () => {
    const failure = await sendOverviewMutation(engine, 'project.unarchive', { project_id: project.id });
    toast(failure ?? `${project.name} was unarchived.`);
  };

  const add = async (userId: string) => {
    if (!engine) return;
    const personName = nameOf(userId);
    try {
      await confirmed(
        () => addProjectMember(engine, project.id, userId),
        personName,
        'add',
        `${personName} was added to ${project.name}.`,
      );
    } catch {
      return;
    }
    // Unless the pull brought the row first (the outcome settled after it): then there is nothing left to hide, and an
    // id kept here would hide the person for good once they are removed.
    setJustAdded((current) => (memberIdsNow.current.has(userId) ? current : new Set(current).add(userId)));
  };

  const remove = (userId: string) => {
    const personName = nameOf(userId);
    return confirmed(
      () => (engine ? removeProjectMember(engine, project.id, userId) : Promise.resolve({ status: 'dropped' })),
      personName,
      'remove',
      `${personName} was removed from ${project.name}.`,
    );
  };

  const removing = flow?.kind === 'remove' ? flow : null;
  const removingName = removing ? nameOf(removing.userId) : '';
  const rows = useFocusAfterRemoval(members.map((user) => user.id));

  // The Triage project's access is fixed and it can't be archived: one card says both.
  const fixed = triage && !archived;
  const sections = [
    { id: 'project-general', label: 'General' },
    { id: 'project-access', label: fixed ? 'Access and archive' : 'Access' },
    ...(isPrivate && !triage ? [{ id: 'project-members', label: 'Members' }] : []),
    ...(fixed ? [] : [{ id: 'project-archive', label: 'Archive' }]),
  ];

  return (
    <>
      <ShellHeader
        title={
          <SettingsBreadcrumb
            team={workspace && team ? { href: routes.team(workspace, team.id), name: team.name } : undefined}
            href={workspace ? routes.projectOverview(workspace, project.prefix) : null}
            name={project.name}
            page={TITLE}
          />
        }
      />
      <ShellContent>
        <SettingsLayout sectionsTitle="Project" sections={sections}>
          <div id="project-general" className={cx(settingsSection, 'gap-16')}>
            <h2 className={sectionHeading}>General</h2>
            <RenameForm
              label="Project name"
              hint="Shown in the sidebar and in lists."
              name={project.name}
              rename={(value) =>
                engine ? renameProject(engine, project.id, value) : Promise.resolve({ kind: 'failed' })
              }
              message={renameProjectMessage}
              renamedToast="Project renamed"
            />
            {/* Fixed at creation (D15), so it is text and no field. */}
            <div className="flex flex-col gap-6">
              <span className="text-small-medium text-text-secondary">Prefix</span>
              <span className="text-body text-text-primary">{project.prefix}</span>
              <p className="m-0 text-small text-text-tertiary">
                Starts every issue ID, like {project.prefix}-1. It can't be changed after the project is created.
              </p>
            </div>
          </div>

          <section
            id="project-access"
            aria-labelledby="project-access-heading"
            className={cx(settingsSection, 'gap-8')}
          >
            <div className="flex items-center justify-between gap-12">
              <h2 id="project-access-heading" className={sectionHeading}>
                {fixed ? 'Access and archive' : 'Access'}
              </h2>
            </div>
            {triage ? (
              <>
                <p className="text-body text-text-secondary">
                  The Triage project is always public. Everyone in {teamName} can see it.
                </p>
                {fixed && <p className="text-body text-text-secondary">The Triage project can’t be archived.</p>}
              </>
            ) : (
              <div className="flex flex-col gap-8">
                <p className="text-body text-text-secondary">
                  {isPrivate
                    ? 'Only the people listed below and the owners can see this project.'
                    : `Everyone in ${teamName} can see this project.`}
                </p>
                <div ref={accessGroup} className="flex items-center gap-12">
                  <fieldset disabled={unavailable !== null} className="min-w-0">
                    <SegmentedControl
                      label="Access"
                      options={ACCESS_OPTIONS}
                      value={project.access}
                      onValueChange={(next) => {
                        if (next !== project.access) setFlow({ kind: next });
                      }}
                    />
                  </fieldset>
                  {unavailable && (
                    <Tooltip label={unavailable}>
                      <p className="text-small text-text-tertiary">{unavailable}</p>
                    </Tooltip>
                  )}
                </div>
              </div>
            )}
            {!isPrivate && !triage && (
              <p className="text-small text-text-tertiary">
                A public project has no member list. To take someone off it, remove them from the team or make the
                project private.
              </p>
            )}
          </section>

          {isPrivate && !triage && (
            <section
              id="project-members"
              aria-labelledby="project-members-heading"
              className={cx(settingsSection, 'gap-8')}
            >
              <div className="flex items-center justify-between gap-12">
                <h2 ref={rows.headingRef} tabIndex={-1} id="project-members-heading" className={sectionHeading}>
                  Members
                </h2>
                <AddMemberButton people={addable} unavailable={unavailable} onAdd={(userId) => void add(userId)} />
              </div>
              <p className="text-body text-text-secondary">Owners see every project without being listed.</p>
              {members.length === 0 ? (
                <p className="text-body text-text-tertiary">No one is listed. Only owners see this project.</p>
              ) : (
                <ul
                  aria-label="Project members"
                  onFocus={rows.onFocus}
                  onBlur={rows.onBlur}
                  className="-mx-8 flex flex-col"
                >
                  {members.map((user) => (
                    <SettingsMemberRow
                      key={user.id}
                      user={user}
                      role={roleOf(user.id)}
                      isYou={user.id === identity?.userId}
                      unavailable={unavailable}
                      onRemove={(returnFocus) =>
                        // Counted when the dialog opens, in the local copy: what it says offline. Online, the server counts.
                        setFlow({
                          kind: 'remove',
                          userId: user.id,
                          assignedIssues: countAssigned(project.id, user.id),
                          returnFocus,
                        })
                      }
                    />
                  ))}
                </ul>
              )}
            </section>
          )}
          {!fixed && (
            <section
              id="project-archive"
              aria-labelledby="project-archive-heading"
              className={cx(settingsSection, 'gap-8')}
            >
              <div className="flex items-center justify-between gap-12">
                <h2 id="project-archive-heading" className={sectionHeading}>
                  Archive
                </h2>
              </div>
              {archived ? (
                <div className="flex flex-col items-start gap-8">
                  <p className="text-body text-text-secondary">
                    This project is archived. It is hidden from navigation and read-only. Its issues keep their status.
                  </p>
                  <div className="flex items-center gap-12">
                    <Button aria-disabled={unavailable !== null ? true : undefined} onClick={() => void unarchive()}>
                      Unarchive project
                    </Button>
                    {unavailable && (
                      <Tooltip label={unavailable}>
                        <p className="text-small text-text-tertiary">{unavailable}</p>
                      </Tooltip>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-start gap-8">
                  <p className="text-body text-text-secondary">
                    Hides the project from navigation and makes it read-only. Only an owner or admin can archive it.
                  </p>
                  <div className="flex items-center gap-12">
                    <Button
                      ref={archiveButton}
                      // Takes the project away, so its words are red; it asks first.
                      className="text-danger-text!"
                      aria-disabled={unavailable !== null ? true : undefined}
                      onClick={() => setFlow({ kind: 'archive' })}
                    >
                      Archive project
                    </Button>
                    {unavailable && (
                      <Tooltip label={unavailable}>
                        <p className="text-small text-text-tertiary">{unavailable}</p>
                      </Tooltip>
                    )}
                  </div>
                </div>
              )}
            </section>
          )}
        </SettingsLayout>
      </ShellContent>

      {flow?.kind === 'private' && (
        <MakePrivateDialog
          projectId={project.id}
          projectName={project.name}
          candidates={teamUsers}
          nameOf={nameOf}
          online={online}
          returnFocus={toggleFocus}
          onConfirm={makePrivate}
          onClose={() => setFlow(null)}
        />
      )}
      {flow?.kind === 'public' && (
        <ConfirmDialog
          open
          title={`Make ${project.name} public?`}
          confirmLabel="Make public"
          unavailable={unavailable ?? undefined}
          returnFocus={toggleFocus}
          onConfirm={makePublic}
          onOpenChange={(open) => {
            if (!open) setFlow(null);
          }}
        >
          Everyone in {teamName} will see this project. Its member list goes away.
        </ConfirmDialog>
      )}
      {flow?.kind === 'archive' && (
        <ConfirmDialog
          open
          tone="danger"
          title={`Archive ${project.name}?`}
          confirmLabel="Archive project"
          unavailable={unavailable ?? undefined}
          returnFocus={archiveButton}
          onConfirm={archive}
          onOpenChange={(open) => {
            if (!open) setFlow(null);
          }}
        >
          It’s hidden from navigation and becomes read-only. Issues keep their status. An owner or admin can unarchive
          it.
        </ConfirmDialog>
      )}
      {removing && (
        <RemoveProjectMemberDialog
          key={removing.userId}
          projectId={project.id}
          projectName={project.name}
          userId={removing.userId}
          name={removingName}
          owner={roleOf(removing.userId) === 'owner'}
          localAssigned={removing.assignedIssues}
          online={online}
          unavailable={unavailable ?? undefined}
          returnFocus={removing.returnFocus}
          onConfirm={() => remove(removing.userId)}
          onClose={() => setFlow(null)}
        />
      )}
    </>
  );
}
