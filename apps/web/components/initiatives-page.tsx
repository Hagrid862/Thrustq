'use client';

import { IconPlus, IconTargetArrow } from '@tabler/icons-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { cx } from '../lib/cx';
import { type InitiativeListRow, selectInitiativeList } from '../lib/initiative/select';
import { initiativeStatusNames, initiativeStatusShapes } from '../lib/initiative/status';
import { dayLabel, progressSentence } from '../lib/project/format';
import { routes } from '../lib/routes';
import { useQuery, useStoreStatus, useWorkspaceRole } from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { usePhone } from '../lib/use-phone';
import { Avatar } from './avatar';
import { Button } from './button';
import { EmptyBody } from './empty-state';
import { HeaderButton } from './header-button';
import { HealthBadge } from './health-badge';
import { InitiativeTabs } from './initiative-tabs';
import { LazyCreateInitiativeDialog } from './lazy-create-initiative-dialog';
import { listHeadClass, listTableClass } from './list-head';
import { ProgressBar } from './progress-bar';
import { ProjectGlyph } from './project-icon';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { ShellPlaceholder } from './shell-placeholder';
import { StatusIcon } from './status-icon';

const TITLE = 'Initiatives';

const columns = ['Name', 'Status', 'Owner', 'Health', 'Projects', 'Progress', 'Target date'];

/**
 * The workspace's initiatives (#709), `/{workspace}/initiatives`: active first, then planned and completed. The number
 * of projects and the progress count only the projects the person sees. It reads the local copy, so it works offline;
 * creating one needs a connection.
 */
export function InitiativesPage({ workspace }: { workspace: string }) {
  const identity = useSyncIdentity();
  const status = useStoreStatus();
  const sync = useSyncStatus();
  const router = useRouter();
  const userId = identity?.userId;
  const guest = useWorkspaceRole(userId) === 'guest';
  const rows = useQuery(`initiative-list:${userId}`, (query) => (userId ? selectInitiativeList(query, userId) : []));
  const [creating, setCreating] = useState(false);
  const phone = usePhone();

  if (!identity || status !== 'ready' || (rows.length === 0 && !sync.hasCopy)) {
    return <ShellPlaceholder title={TITLE} />;
  }
  // A guest sees no initiative (#715).
  if (guest) return <ShellNotFound />;

  return (
    <>
      <ShellHeader
        title={TITLE}
        views={<InitiativeTabs workspace={workspace} current="initiatives" />}
        actions={
          <HeaderButton icon={IconPlus} aria-haspopup="dialog" onClick={() => setCreating(true)}>
            New initiative
          </HeaderButton>
        }
      />
      <ShellContent>
        <div
          className={cx(
            'p-8',
            // Centred like the other empty states.
            rows.length === 0 && 'flex min-h-full items-center justify-center',
          )}
        >
          {rows.length === 0 ? (
            <EmptyBody
              icon={IconTargetArrow}
              status
              sentence="No initiatives yet"
              hint="An initiative groups projects toward a goal."
            >
              <Button variant="primary" icon={IconPlus} aria-haspopup="dialog" onClick={() => setCreating(true)}>
                New initiative
              </Button>
            </EmptyBody>
          ) : phone ? (
            <ul aria-label={TITLE} className="m-0 flex list-none flex-col gap-2 p-0">
              {rows.map((row) => (
                <PhoneRow key={row.initiative.id} workspace={workspace} row={row} />
              ))}
            </ul>
          ) : (
            <div className="relative overflow-x-auto">
              <table className={listTableClass}>
                <caption className="sr-only">Initiatives</caption>
                <thead>
                  <tr>
                    {columns.map((column) => (
                      <th key={column} scope="col" className={cx(listHeadClass, 'whitespace-nowrap px-8')}>
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <Row key={row.initiative.id} workspace={workspace} row={row} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </ShellContent>
      <LazyCreateInitiativeDialog
        open={creating}
        onOpenChange={setCreating}
        onCreated={(id) => router.push(routes.initiative(workspace, id))}
      />
    </>
  );
}

const cell = 'h-40 whitespace-nowrap px-8 text-text-secondary group-hover/row:bg-surface-hover';
/** A sub-initiative (#810) sits under its parent, a step further in per level. */
const indents = ['', 'pl-24', 'pl-48', 'pl-64', 'pl-80'];

const muted = (text: string) => <span className="text-text-tertiary">{text}</span>;

function Name({ workspace, row }: { workspace: string; row: InitiativeListRow }) {
  const { initiative, depth } = row;
  return (
    <span className={cx('flex min-w-0 items-center gap-8', indents[depth])}>
      <ProjectGlyph project={initiative} />
      <Link
        href={routes.initiative(workspace, initiative.id)}
        className="touch-target min-w-0 max-w-240 rounded-4 text-text-primary outline-offset-2 hover:underline"
      >
        <span className="block truncate">{initiative.name}</span>
      </Link>
    </span>
  );
}

function Status({ status }: { status: InitiativeListRow['initiative']['status'] }) {
  return (
    <span className="flex items-center gap-6">
      <StatusIcon status={initiativeStatusShapes[status]} />
      {initiativeStatusNames[status]}
    </span>
  );
}

function Owner({ row }: { row: InitiativeListRow }) {
  if (!row.initiative.owner_id || !row.ownerName) return muted('No owner');
  return (
    <span className="flex min-w-0 items-center gap-6">
      <Avatar name={row.ownerName} userId={row.initiative.owner_id} size={16} aria-hidden />
      <span className="truncate">{row.ownerName}</span>
    </span>
  );
}

function Progress({ row }: { row: InitiativeListRow }) {
  return (
    <span className="flex items-center gap-8 tabular-nums">
      <ProgressBar done={row.done} total={row.total} className="w-64" />
      {progressSentence(row)}
    </span>
  );
}

function Row({ workspace, row }: { workspace: string; row: InitiativeListRow }) {
  const { initiative, health } = row;
  return (
    <tr className="group/row [&>*:first-child]:rounded-l-8 [&>*:last-child]:rounded-r-8">
      <th scope="row" className={cx(cell, 'text-left font-normal')}>
        <Name workspace={workspace} row={row} />
      </th>
      <td className={cell}>
        <Status status={initiative.status} />
      </td>
      <td className={cell}>
        <Owner row={row} />
      </td>
      <td className={cell}>{health ? <HealthBadge health={health} /> : muted('No updates')}</td>
      <td className={`${cell} tabular-nums`}>{row.projects}</td>
      <td className={cell}>
        <Progress row={row} />
      </td>
      <td className={cell}>{dayLabel(initiative.target_date) ?? muted('No date')}</td>
    </tr>
  );
}

/** A phone's row: the name and health, then status, owner, projects and date, then the progress. Nothing is cut off. */
function PhoneRow({ workspace, row }: { workspace: string; row: InitiativeListRow }) {
  const { initiative, health } = row;
  const target = dayLabel(initiative.target_date);
  return (
    <li className="flex flex-col gap-4 rounded-8 px-8 py-10 hover:bg-surface-hover">
      <span className="flex items-center justify-between gap-8">
        <Name workspace={workspace} row={row} />
        {health && <HealthBadge health={health} />}
      </span>
      <span
        className={cx(
          'flex flex-wrap items-center gap-x-12 gap-y-4 text-small text-text-secondary',
          indents[row.depth] || 'pl-24',
        )}
      >
        <Status status={initiative.status} />
        {row.ownerName && <Owner row={row} />}
        <span>
          {row.projects} {row.projects === 1 ? 'project' : 'projects'}
        </span>
        {target && <span>{target}</span>}
      </span>
      <span className="flex items-center pl-24 text-small text-text-tertiary">
        <Progress row={row} />
      </span>
    </li>
  );
}
