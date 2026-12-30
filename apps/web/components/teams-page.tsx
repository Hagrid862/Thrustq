'use client';

import { ProgressBar } from '@lurtia/lurt';
import { IconDoorExit, IconLock, IconPlus, IconSettings } from '@tabler/icons-react';
import { cycleLabel, isWorkspaceAdmin, type SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { currentCycleOf, todayOf } from '../lib/cycle/cycles';
import { useNow } from '../lib/issue/use-now';
import { useListMotion } from '../lib/list/use-list-motion';
import { projectProgressLabel, projectProgressText } from '../lib/project/progress';
import { routes } from '../lib/routes';
import {
  selectCycleProgress,
  selectCyclesOf,
  selectSidebarProjects,
  selectTeamMembers,
  selectVisibleTeams,
  useQuery,
  useStoreStatus,
  useWorkspaceRole,
} from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { changeTeamAccess, leaveTeamText } from '../lib/team/access';
import { nestTeams } from '../lib/team/tree';
import { toast } from '../lib/toast';
import { AvatarStack } from './avatar-stack';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { EmptyState } from './empty-state';
import { Icon } from './icon';
import { LazyCreateTeamDialog } from './lazy-create-dialogs';
import { listRow } from './list-heading';
import { RowMenu } from './row-menu';
import { SettingsPageColumn, SettingsPlaceholder } from './settings-page';
import { settingsEmpty } from './settings-section';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';

const TITLE = 'Teams';

type Row = {
  team: SyncRow<'team'>;
  sub: boolean;
  members: SyncRow<'user'>[];
  joined: boolean;
  subTeamsJoined: boolean;
  /** The projects the person can see, without the team's own place for new issues. */
  projects: number;
  cycle: SyncRow<'cycle'> | undefined;
  progress: { done: number; total: number };
};

const counted = (count: number, one: string) => `${count} ${count === 1 ? one : `${one}s`}`;

/**
 * The teams page (#715): every team the person can see, sub-teams under their parent, each with its people, its projects
 * and how far its current cycle is, and Join on a public team they aren't in. Leave and, for owners and admins, the
 * team's settings are in the row's menu. Owners and admins also make teams here. The list is the
 * local copy, so it reads offline; joining and leaving need a connection.
 */
export function TeamsPage({ workspace }: { workspace: string }) {
  const identity = useSyncIdentity();
  const userId = identity?.userId ?? '';
  const status = useStoreStatus();
  const sync = useSyncStatus();
  const role = useWorkspaceRole(identity?.userId);
  const today = todayOf(useNow());
  const rows = useQuery(`teams-page:${userId}:${today}`, (query): Row[] => {
    const teams = selectVisibleTeams(query, userId).map((team) => {
      const members = selectTeamMembers(query, team.id);
      return { ...team, members, joined: members.some((user) => user.id === userId) };
    });
    return nestTeams(teams).map(({ team: { members, joined, ...team }, sub }) => {
      const cycle = currentCycleOf(selectCyclesOf(query, team.id), today);
      return {
        team,
        sub,
        members,
        joined,
        subTeamsJoined: teams.some((other) => other.parent_id === team.id && other.joined),
        projects: selectSidebarProjects(query, team.id, userId).filter(({ id }) => id !== team.default_project_id)
          .length,
        cycle,
        progress: cycle ? selectCycleProgress(query, cycle.id, userId) : { done: 0, total: 0 },
      };
    });
  });
  const manages = isWorkspaceAdmin(role);
  const list = useRef<HTMLUListElement>(null);
  const ready = Boolean(identity) && status === 'ready';
  // A team that is made, or goes from the person's sight, does so in sight.
  useListMotion(list, ready ? rows.map((row) => row.team.id) : null);

  // A copy that has not had its first pull holds no team yet: not "no teams".
  if (!identity || status !== 'ready' || (rows.length === 0 && !sync.hasCopy)) {
    return <SettingsPlaceholder title={TITLE} />;
  }

  return (
    <>
      <ShellHeader title={TITLE} actions={manages ? <NewTeam workspace={workspace} /> : undefined} />
      <ShellContent>
        <SettingsPageColumn>
          {rows.length === 0 ? (
            <div className={settingsEmpty}>
              <EmptyState kind="no-team" />
            </div>
          ) : (
            <ul ref={list} aria-label={TITLE} className="relative flex flex-col">
              {rows.map((row) => (
                <TeamRow
                  key={row.team.id}
                  workspace={workspace}
                  row={row}
                  guest={role === 'guest'}
                  owner={role === 'owner'}
                  manages={manages}
                />
              ))}
            </ul>
          )}
        </SettingsPageColumn>
      </ShellContent>
    </>
  );
}

function TeamRow({
  workspace,
  row: { team, sub, members, joined, subTeamsJoined, projects, cycle, progress },
  guest,
  owner,
  manages,
}: {
  workspace: string;
  row: Row;
  guest: boolean;
  owner: boolean;
  manages: boolean;
}) {
  const engine = useSyncEngine();
  const { unavailable } = useConnectionGuard();
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  // The dialog stays once it has been asked for, so it can be seen to close.
  const [asked, setAsked] = useState(false);
  // The last control of the row: Join, or the menu where there is one.
  const button = useRef<HTMLButtonElement>(null);
  const router = useRouter();
  const inert = busy || unavailable !== undefined;
  // A guest can't join anything, and a private team is joined by being added to it: only an owner sees one unjoined.
  const joinable = !joined && !guest && (team.access === 'public' || owner);

  const change = async (name: 'team.join' | 'team.leave', done: string) => {
    if (!engine) return;
    setBusy(true);
    const problem = await changeTeamAccess(engine, team.id, { name });
    setBusy(false);
    toast(problem ?? done);
  };

  const people = counted(members.length, 'member');
  const work = counted(projects, 'project');
  const running = cycle && cycleLabel(cycle);

  return (
    <li
      aria-label={team.name}
      data-motion-key={team.id}
      // A sub-team is set in by its content, so every row's fill is as wide as the others.
      className={cx(listRow, 'h-14 gap-4 pr-2', sub && 'pl-10')}
    >
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex min-w-0 items-center gap-2">
          {/* Stretched over the row, under its buttons. */}
          <Link
            href={routes.team(workspace, team.id)}
            className="min-w-0 truncate rounded-xs text-body-medium text-text-primary -outline-offset-2 after:absolute after:inset-0 after:rounded-lg"
          >
            {team.name}
          </Link>
          {team.access === 'private' && (
            <>
              <Icon as={IconLock} className="shrink-0 text-text-tertiary" />
              <span className="sr-only">, private</span>
            </>
          )}
          {sub && <span className="sr-only">, sub-team</span>}
        </div>
        <p className="m-0 truncate text-small text-text-tertiary">
          {people} · {work}
          {/* What the columns say, where there is no room for them. */}
          {running && <span className="@min-[34rem]:hidden"> · {projectProgressText(progress)} this cycle</span>}
        </p>
      </div>
      <span className="flex w-28 shrink-0 @max-[44rem]:hidden @min-[80rem]:w-[18%]">
        <AvatarStack people={members} />
      </span>
      <span className="flex w-64 shrink-0 items-center gap-3 text-small text-text-tertiary @max-[34rem]:hidden @min-[80rem]:w-[38%]">
        {running ? (
          <>
            <span title={running} className="w-28 truncate text-text-secondary @min-[80rem]:w-64">
              {running}
            </span>
            <ProgressBar
              aria-label={`Progress of ${running}`}
              aria-valuetext={projectProgressLabel(progress)}
              value={progress.total === 0 ? 0 : Math.round((progress.done / progress.total) * 100)}
              className="min-w-0 flex-1"
            />
            <span aria-hidden className="w-10 shrink-0 tabular-nums">
              {projectProgressText(progress)}
            </span>
          </>
        ) : (
          'No current cycle'
        )}
      </span>
      <div className="relative flex shrink-0 items-center justify-end gap-1 @min-[34rem]:min-w-22">
        {joinable && (
          <Button
            ref={manages ? undefined : button}
            size="small"
            className="min-w-16 justify-center"
            aria-label={`Join ${team.name}`}
            aria-disabled={inert || undefined}
            aria-busy={busy || undefined}
            onClick={() => !inert && void change('team.join', `You joined ${team.name}.`)}
          >
            Join
          </Button>
        )}
        {(joined || manages) && (
          <RowMenu
            ref={button}
            label={`Actions for ${team.name}`}
            items={[
              ...(manages
                ? [
                    {
                      id: 'settings',
                      items: [
                        {
                          id: 'settings',
                          label: 'Team settings',
                          icon: IconSettings,
                          onSelect: () => router.push(routes.teamSettings(workspace, team.id)),
                        },
                      ],
                    },
                  ]
                : []),
              ...(joined
                ? [
                    {
                      id: 'leave',
                      items: [
                        {
                          id: 'leave',
                          label: 'Leave team',
                          icon: IconDoorExit,
                          tone: 'danger' as const,
                          disabled: inert,
                          disabledReason: unavailable,
                          onSelect: () => {
                            setAsked(true);
                            setLeaving(true);
                          },
                        },
                      ],
                    },
                  ]
                : []),
            ]}
          />
        )}
      </div>
      {asked && (
        <ConfirmDialog
          tone="danger"
          open={leaving}
          onOpenChange={(open) => !open && setLeaving(false)}
          returnFocus={button}
          title={`Leave ${team.name}?`}
          confirmLabel={`Leave ${team.name}`}
          unavailable={unavailable}
          onConfirm={async () => {
            await change('team.leave', `You left ${team.name}.`);
            setLeaving(false);
          }}
        >
          {/* A guest loses even a public team: they see only the teams they are in. */}
          {leaveTeamText(team.name, guest ? 'private' : team.access, subTeamsJoined, owner)}
        </ConfirmDialog>
      )}
    </li>
  );
}

/** "New team" in the page header: the dialog the sidebar's "+" opens. */
function NewTeam({ workspace }: { workspace: string }) {
  const router = useRouter();
  const { unavailable } = useConnectionGuard();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button
        ref={button}
        variant="primary"
        size="small"
        icon={IconPlus}
        aria-haspopup="dialog"
        aria-disabled={unavailable ? true : undefined}
        onClick={() => !unavailable && setOpen(true)}
      >
        New team
      </Button>
      <LazyCreateTeamDialog
        open={open}
        onOpenChange={setOpen}
        returnFocus={button}
        onCreated={(prefix) => router.push(routes.project(workspace, prefix))}
      />
    </>
  );
}
