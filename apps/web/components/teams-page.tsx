'use client';

import { IconLock, IconPlus, IconSettings } from '@tabler/icons-react';
import { isWorkspaceAdmin, type SyncRow } from '@thrustq/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { useListMotion } from '../lib/list/use-list-motion';
import { routes } from '../lib/routes';
import { selectTeamMembers, selectVisibleTeams, useQuery, useStoreStatus, useWorkspaceRole } from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { changeTeamAccess, leaveTeamText } from '../lib/team/access';
import { nestTeams } from '../lib/team/tree';
import { toast } from '../lib/toast';
import { Button, iconButtonClass } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { Icon } from './icon';
import { LazyCreateTeamDialog } from './lazy-create-dialogs';
import { listRow, stateArrival } from './list-heading';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellPlaceholder } from './shell-placeholder';

const TITLE = 'Teams';

type Row = { team: SyncRow<'team'>; sub: boolean; members: number; joined: boolean; subTeamsJoined: boolean };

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
      const members = selectTeamMembers(query, team.id);
      return { ...team, count: members.length, joined: members.some((user) => user.id === userId) };
    });
    return nestTeams(teams).map(({ team, sub }) => ({
      team,
      sub,
      members: team.count,
      joined: team.joined,
      subTeamsJoined: teams.some((other) => other.parent_id === team.id && other.joined),
    }));
  });
  const manages = isWorkspaceAdmin(role);
  const list = useRef<HTMLUListElement>(null);
  const ready = Boolean(identity) && status === 'ready';
  // A team that is made, or goes from the person's sight, does so in sight.
  useListMotion(list, ready ? rows.map((row) => row.team.id) : null);

  // A copy that has not had its first pull holds no team yet: not "no teams".
  if (!identity || status !== 'ready' || (rows.length === 0 && !sync.hasCopy)) {
    return <ShellPlaceholder title={TITLE} width="page" />;
  }

  return (
    <>
      <ShellHeader title={TITLE} actions={manages ? <NewTeam workspace={workspace} /> : undefined} />
      <ShellContent width="page">
        {rows.length === 0 ? (
          <p
            className={cx(
              stateArrival,
              'flex min-h-full items-center justify-center px-6 py-12 text-center text-reading text-text-secondary',
            )}
          >
            You're not in a team yet. Ask an owner or admin to add you.
          </p>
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
      </ShellContent>
    </>
  );
}

function TeamRow({
  workspace,
  row: { team, sub, members, joined, subTeamsJoined },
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
      data-motion-key={team.id}
      // A sub-team is set in by its content, so every row's fill is as wide as the others.
      className={cx(listRow, 'h-row pr-2 max-md:h-11', sub && 'pl-10')}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <Link
          href={routes.team(workspace, team.id)}
          className="min-w-0 truncate rounded-xs text-body text-text-primary focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:outline-solid"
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
        <span className="shrink-0 text-small text-text-tertiary">
          {members === 1 ? '1 member' : `${members} members`}
        </span>
      </div>
      {(joined || joinable) && (
        <Button
          ref={button}
          size="small"
          className="min-w-16 justify-center"
          aria-label={joined ? `Leave ${team.name}` : `Join ${team.name}`}
          aria-disabled={inert || undefined}
          aria-busy={busy || undefined}
          onClick={() => {
            if (inert) return;
            if (joined) {
              setAsked(true);
              setLeaving(true);
            } else void change('team.join', `You joined ${team.name}.`);
          }}
        >
          {joined ? 'Leave' : 'Join'}
        </Button>
      )}
      {manages && (
        <Link
          href={routes.teamSettings(workspace, team.id)}
          aria-label={`Settings of ${team.name}`}
          className={cx(iconButtonClass('text', 'small'), 'shrink-0 max-md:size-11')}
        >
          <Icon as={IconSettings} />
        </Link>
      )}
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
