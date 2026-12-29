'use client';

import { IconPlus } from '@tabler/icons-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { type InitiativeListRow, selectInitiativeList } from '../lib/initiative/select';
import { initiativeStatusNames } from '../lib/initiative/status';
import { useListMotion } from '../lib/list/use-list-motion';
import { dayLabel, progressSentence } from '../lib/project/format';
import { routes } from '../lib/routes';
import { useQuery, useStoreStatus, useWorkspaceRole } from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { usePhone } from '../lib/use-phone';
import { Button } from './button';
import { HealthBadge } from './health-badge';
import { InitiativeTabs } from './initiative-tabs';
import { LazyCreateInitiativeDialog } from './lazy-create-initiative-dialog';
import { listRow, stateArrival } from './list-heading';
import { ProjectGlyph } from './project-icon';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { ShellPlaceholder } from './shell-placeholder';
import { bodyCell, headCell } from './table-look';

const TITLE = 'Initiatives';

const columns = ['Name', 'Status', 'Owner', 'Health', 'Projects', 'Progress', 'Target date'];

/**
 * The workspace's initiatives (#709), `/{workspace}/initiatives`: active first, then planned and completed. The number
 * of projects and the progress count only the projects the person sees. It reads the local copy, so it works offline;
 * creating one needs a connection. A table like the projects', and on a phone a row of two lines each.
 */
export function InitiativesPage({ workspace }: { workspace: string }) {
  const identity = useSyncIdentity();
  const status = useStoreStatus();
  const sync = useSyncStatus();
  const router = useRouter();
  const phone = usePhone();
  const userId = identity?.userId;
  const guest = useWorkspaceRole(userId) === 'guest';
  const rows = useQuery(`initiative-list:${userId}`, (query) => (userId ? selectInitiativeList(query, userId) : []));
  const [creating, setCreating] = useState(false);
  const ready = Boolean(identity) && status === 'ready' && (rows.length > 0 || sync.hasCopy);
  const list = useRef<HTMLDivElement>(null);
  useListMotion(list, ready ? rows.map((row) => row.initiative.id) : null);

  if (!ready) {
    return <ShellPlaceholder title={TITLE} />;
  }
  // A guest sees no initiative (#715).
  if (guest) return <ShellNotFound />;

  return (
    <>
      <ShellHeader
        title={TITLE}
        pages={<InitiativeTabs workspace={workspace} current="initiatives" />}
        actions={
          <Button
            variant="primary"
            size="small"
            icon={IconPlus}
            aria-haspopup="dialog"
            onClick={() => setCreating(true)}
          >
            {/* A phone header has room for the icon only; the name stays. */}
            <span className="max-md:sr-only">New initiative</span>
          </Button>
        }
      />
      <ShellContent className="flex flex-col">
        <div className={cx('relative flex min-h-48 flex-1 flex-col', stateArrival)}>
          {/* Over the list, so the last row fades where it was. */}
          {rows.length === 0 && (
            <p
              role="status"
              className={cx(
                stateArrival,
                'absolute inset-0 m-0 flex items-center justify-center px-6 text-center text-reading text-text-secondary',
              )}
            >
              No initiatives yet. An initiative groups projects toward a goal.
            </p>
          )}
          <div ref={list} className={cx('relative shrink-0', !phone && 'overflow-x-auto')}>
            {rows.length === 0 ? null : phone ? (
              <ul aria-label={TITLE} className="m-0 flex list-none flex-col p-0">
                {rows.map((row) => (
                  <ListItem key={row.initiative.id} workspace={workspace} row={row} />
                ))}
              </ul>
            ) : (
              <table className="w-full border-separate border-spacing-0 text-body">
                <caption className="sr-only">Initiatives</caption>
                <thead>
                  <tr>
                    {columns.map((column, index) => (
                      <th key={column} scope="col" className={cx(headCell, index === 0 && 'sticky left-0 z-10')}>
                        {column}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <TableRow key={row.initiative.id} workspace={workspace} row={row} />
                  ))}
                </tbody>
              </table>
            )}
          </div>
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

const cell = cx(bodyCell, 'text-text-secondary');
/** A sub-initiative (#810) sits under its parent, a step further in per level. */
const indents = ['', 'pl-6', 'pl-12', 'pl-16', 'pl-20'];

type RowProps = { workspace: string; row: InitiativeListRow };

function TableRow({ workspace, row }: RowProps) {
  const { initiative, health, depth } = row;
  return (
    <tr data-motion-key={initiative.id} className="group/row">
      {/* It stays while the other columns scroll under it. */}
      <th scope="row" className={cx(bodyCell, 'sticky left-0 z-10 bg-surface-panel text-left font-normal')}>
        <span className={cx('flex items-center gap-2', indents[depth])}>
          <ProjectGlyph project={initiative} />
          <Link
            href={routes.initiative(workspace, initiative.id)}
            className="max-w-60 truncate max-lg:max-w-40 rounded-xs text-text-primary outline-offset-2 hover:underline"
          >
            {initiative.name}
          </Link>
        </span>
      </th>
      <td className={cell}>{initiativeStatusNames[initiative.status]}</td>
      <td className={cell}>{row.ownerName ?? <span className="text-text-tertiary">No owner</span>}</td>
      <td className={cell}>
        {health ? <HealthBadge health={health} /> : <span className="text-text-tertiary">No updates</span>}
      </td>
      <td className={cx(cell, 'tabular-nums')}>{row.projects}</td>
      <td className={cx(cell, 'tabular-nums')}>{progressSentence(row)}</td>
      <td className={cell}>
        {dayLabel(initiative.target_date) ?? <span className="text-text-tertiary">No date</span>}
      </td>
    </tr>
  );
}

/** A phone's row: the name and the health, under them what the table's other columns hold, on as many lines as it takes. */
function ListItem({ workspace, row }: RowProps) {
  const { initiative, health, depth } = row;
  const facts = [
    initiativeStatusNames[initiative.status],
    row.ownerName,
    `${row.projects} project${row.projects === 1 ? '' : 's'}`,
    progressSentence(row),
    dayLabel(initiative.target_date),
  ].filter(Boolean);
  return (
    <li data-motion-key={initiative.id} className={cx(listRow, 'min-h-11 items-start py-2', indents[depth])}>
      <span className="flex h-5 shrink-0 items-center">
        <ProjectGlyph project={initiative} />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex min-w-0 items-center gap-2">
          {/* Stretched over the row, so a tap anywhere opens the initiative. */}
          <Link
            href={routes.initiative(workspace, initiative.id)}
            className="min-w-0 truncate rounded-xs text-body text-text-primary outline-offset-2 after:absolute after:inset-0"
          >
            {initiative.name}
          </Link>
          <span className="flex-1" />
          {health && <HealthBadge health={health} />}
        </div>
        <p className="m-0 flex flex-wrap gap-x-1 text-small text-text-tertiary">
          {facts.map((fact, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: plain text in a fixed order
            <span key={index}>
              {fact}
              {index < facts.length - 1 && <span aria-hidden> ·</span>}
            </span>
          ))}
        </p>
      </div>
    </li>
  );
}
