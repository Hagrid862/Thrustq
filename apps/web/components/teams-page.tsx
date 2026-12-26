'use client';

import { IconLock, IconPlus, IconSettings, IconUsers } from '@tabler/icons-react';
import { isWorkspaceAdmin, type SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { routes } from '../lib/routes';
import {
  canSeeProject,
  personLabel,
  selectProjectsOf,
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
import { Avatar } from './avatar';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { EmptyBody } from './empty-state';
import { HeaderButton } from './header-button';
import { Icon } from './icon';
import { LazyCreateTeamDialog } from './lazy-create-dialogs';
import { listHeadClass } from './list-head';
import { SettingsLayout, settingsCard } from './settings-layout';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellPlaceholder } from './shell-placeholder';

const TITLE = 'Teams';

type Row = {
  team: SyncRow<'team'>;
  sub: boolean;
  members: readonly { id: string; name: string }[];
  /** The team's live projects the person can see. */
  projects: number;
  joined: boolean;
  subTeamsJoined: boolean;
};

/** The columns from `md`: name, access, members, projects, actions. The headings and every row share them. */
const columns = 'md:grid md:grid-cols-[minmax(0,1fr)_96px_160px_80px_104px] md:items-center md:gap-12';

/**
 * The teams page (#715): every team the person can see, sub-teams under their parent, with Join on a public team they
 * aren't in and Leave on their own. Owners and admins also make teams here and open their settings. The list is the
 * local copy, so it reads offline; joining and leaving need a connection.
 */
export function TeamsPage({ workspace }: { workspace: string }) {
  const identity = useSyncIdentity();
  const userId = identity?.userId ?? '';
  const status = useStoreStatus();
  const sync = useSyncStatus();
  const role = useWorkspaceRole(identity?.userId);
  const rows = useQuery(`teams-page:${userId}`, (query): Row[] => {
    const teams = selectVisibleTeams(query, userId).map((team) => {
      const people = selectTeamMembers(query, team.id);
      const projects = selectProjectsOf(query, team.id).filter((project) =>
        canSeeProject(query, project, userId, role),
      );
      return {
        ...team,
        people: people.map((user) => ({ id: user.id, name: personLabel(user) })),
        projects: projects.length,
        joined: people.some((user) => user.id === userId),
      };
    });
    return nestTeams(teams).map(({ team, sub }) => ({
      team,
      sub,
      members: team.people,
      projects: team.projects,
      joined: team.joined,
      subTeamsJoined: teams.some((other) => other.parent_id === team.id && other.joined),
    }));
  });
  const manages = isWorkspaceAdmin(role);

  // A copy that has not had its first pull holds no team yet: not "no teams".
  if (!identity || status !== 'ready' || (rows.length === 0 && !sync.hasCopy)) {
    return <ShellPlaceholder title={TITLE} />;
  }

  return (
    <>
      <ShellHeader title={TITLE} actions={manages ? <NewTeam workspace={workspace} place="header" /> : undefined} />
      <ShellContent>
        {rows.length === 0 ? (
          <div className="flex min-h-full items-center justify-center p-16">
            <EmptyBody icon={IconUsers} sentence="You're not in a team yet" hint="Ask an owner or admin to add you." />
          </div>
        ) : (
          <SettingsLayout>
            <p className="m-0 max-w-560 text-reading text-text-secondary">
              Each team has its own projects, statuses and members. Join a public team to see it in your sidebar.
            </p>
            <div className={cx(settingsCard, 'flex flex-col gap-2 p-8')}>
              {/* Seen only: every row says these words itself. */}
              <div aria-hidden className={cx(listHeadClass, columns, 'hidden rounded-8 px-16')}>
                <span>Name</span>
                <span>Access</span>
                <span>Members</span>
                <span>Projects</span>
              </div>
              <ul aria-label={TITLE} className="m-0 flex list-none flex-col gap-2 p-0">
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
              {manages && rows.length === 1 && (
                <EmptyBody
                  compact
                  icon={IconUsers}
                  sentence="One team so far"
                  hint="Each team has its own projects, statuses and members."
                  className="mt-12"
                >
                  <NewTeam workspace={workspace} place="empty" />
                </EmptyBody>
              )}
            </div>
          </SettingsLayout>
        )}
      </ShellContent>
    </>
  );
}

function TeamRow({
  workspace,
  row: { team, sub, members, projects, joined, subTeamsJoined },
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
  const button = useRef<HTMLButtonElement>(null);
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

  return (
    <li
      aria-label={team.name}
      className={cx(
        columns,
        'flex min-h-44 items-center gap-12 rounded-8 px-16 py-4 hover:bg-surface-hover max-md:gap-8 max-md:py-8',
      )}
    >
      {/* On a phone the access and the counts are the name's second line; from `md` each has its column. */}
      <div className="flex min-w-0 flex-1 flex-col gap-2 md:contents">
        <span className={cx('flex min-w-0 items-center gap-8', sub && 'pl-24')}>
          <Link
            href={routes.team(workspace, team.id)}
            className="touch-target min-w-0 rounded-4 text-body text-text-primary focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:outline-solid"
          >
            {/* Cut short here: an `overflow` on the link would clip its touch target. */}
            <span className="block truncate">{team.name}</span>
          </Link>
          {sub && <span className="sr-only">, sub-team</span>}
        </span>
        <span className="flex flex-wrap items-center gap-x-6 gap-y-2 text-small text-text-secondary md:contents">
          <span className="md:justify-self-start">
            <span className="inline-flex h-20 items-center gap-4 rounded-full border border-transparent bg-surface-chip px-8">
              {team.access === 'private' && <Icon as={IconLock} size={14} className="shrink-0 text-text-tertiary" />}
              {team.access === 'private' ? 'Private' : 'Public'}
            </span>
          </span>
          <span className="flex min-w-0 items-center gap-8">
            {members.length > 0 && (
              <span aria-hidden className="flex shrink-0 gap-2 max-md:hidden">
                {members.slice(0, 3).map((member) => (
                  <Avatar key={member.id} name={member.name} userId={member.id} size={18} />
                ))}
              </span>
            )}
            <span>{members.length === 1 ? '1 member' : `${members.length} members`}</span>
          </span>
          <span>
            {projects}
            <span className="md:sr-only"> {projects === 1 ? 'project' : 'projects'}</span>
          </span>
        </span>
      </div>
      <span className="flex shrink-0 items-center justify-end gap-4 max-md:gap-0">
        {(joined || joinable) && (
          <Button
            ref={button}
            variant="secondary"
            size="small"
            className="max-md:min-h-36"
            aria-label={joined ? `Leave ${team.name}` : `Join ${team.name}`}
            aria-disabled={inert || undefined}
            aria-busy={busy || undefined}
            onClick={() => {
              if (inert) return;
              if (joined) setLeaving(true);
              else void change('team.join', `You joined ${team.name}.`);
            }}
          >
            {joined ? 'Leave' : 'Join'}
          </Button>
        )}
        {manages && (
          <Link
            href={routes.teamSettings(workspace, team.id)}
            aria-label={`Settings of ${team.name}`}
            className="grid size-24 shrink-0 place-items-center rounded-8 text-text-tertiary hover:bg-surface-chip hover:text-text-secondary focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:outline-solid max-md:size-44"
          >
            <Icon as={IconSettings} />
          </Link>
        )}
      </span>
      {leaving && (
        <ConfirmDialog
          tone="danger"
          open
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

/** "New team", in the page header or under a list of one: the dialog the sidebar's "+" opens. */
function NewTeam({ workspace, place }: { workspace: string; place: 'header' | 'empty' }) {
  const router = useRouter();
  const { unavailable } = useConnectionGuard();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const Create = place === 'header' ? HeaderButton : Button;
  return (
    <>
      <Create
        variant="primary"
        ref={button}
        icon={IconPlus}
        aria-haspopup="dialog"
        aria-disabled={unavailable ? true : undefined}
        onClick={() => !unavailable && setOpen(true)}
      >
        New team
      </Create>
      <LazyCreateTeamDialog
        open={open}
        onOpenChange={setOpen}
        returnFocus={button}
        onCreated={(prefix) => router.push(routes.project(workspace, prefix))}
      />
    </>
  );
}
