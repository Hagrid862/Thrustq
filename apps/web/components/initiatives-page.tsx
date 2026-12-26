'use client';

import { IconPlus , IconTargetArrow } from '@tabler/icons-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { cx } from '../lib/cx';
import { type InitiativeListRow, selectInitiativeList } from '../lib/initiative/select';
import { initiativeStatusNames } from '../lib/initiative/status';
import { dayLabel, progressSentence } from '../lib/project/format';
import { routes } from '../lib/routes';
import { useQuery, useStoreStatus, useWorkspaceRole } from '../lib/store';
import { useSyncIdentity, useSyncStatus } from '../lib/sync/provider';
import { Button } from './button';
import { EmptyBody } from './empty-state';
import { HealthBadge } from './health-badge';
import { InitiativeTabs } from './initiative-tabs';
import { LazyCreateInitiativeDialog } from './lazy-create-initiative-dialog';
import { ProjectGlyph } from './project-icon';
import { ShellContent } from './shell-content';
import { ShellHeader } from './shell-header';
import { ShellNotFound } from './shell-not-found';
import { ShellPlaceholder } from './shell-placeholder';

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
          <Button variant="primary" icon={IconPlus} aria-haspopup="dialog" onClick={() => setCreating(true)}>
            {/* A phone header has room for the icon only; the name stays. */}
            <span className="max-md:sr-only">New initiative</span>
          </Button>
        }
      />
      <ShellContent>
        <div
          className={cx(
            'px-16 py-16',
            // Centred like the other empty states.
            rows.length === 0 && 'flex min-h-full items-center justify-center',
          )}
        >
          {rows.length === 0 ? (
            <EmptyBody icon={IconTargetArrow} status sentence="No initiatives yet. An initiative groups projects toward a goal.">
              <Button icon={IconPlus} aria-haspopup="dialog" onClick={() => setCreating(true)}>
                Create an initiative
              </Button>
            </EmptyBody>
          ) : (
            <div className="relative -mx-16 overflow-x-auto">
              <table className="w-full border-collapse text-body [&_tr>*:first-child]:pl-16 [&_tr>*:last-child]:pr-16">
                <caption className="sr-only">Initiatives</caption>
                <thead>
                  <tr>
                    {columns.map((column) => (
                      <th
                        key={column}
                        scope="col"
                        className="whitespace-nowrap px-8 py-6 text-left text-small-medium text-text-tertiary"
                      >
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

const cell = 'whitespace-nowrap px-8 py-6 text-text-secondary';
/** A sub-initiative (#810) sits under its parent, a step further in per level. */
const indents = ['', 'pl-24', 'pl-48', 'pl-64', 'pl-80'];

function Row({ workspace, row }: { workspace: string; row: InitiativeListRow }) {
  const { initiative, health, depth } = row;
  return (
    <tr className="hover:bg-surface-hover max-md:h-44 [&>*:first-child]:rounded-l-8 [&>*:last-child]:rounded-r-8">
      <th scope="row" className="px-8 py-6 text-left font-normal">
        <span className={cx('flex items-center gap-8', indents[depth])}>
          <ProjectGlyph project={initiative} />
          <Link
            href={routes.initiative(workspace, initiative.id)}
            className="touch-target min-w-0 max-w-240 rounded-4 text-text-primary outline-offset-2 hover:underline"
          >
            <span className="block truncate">{initiative.name}</span>
          </Link>
        </span>
      </th>
      <td className={cell}>{initiativeStatusNames[initiative.status]}</td>
      <td className={cell}>{row.ownerName ?? <span className="text-text-tertiary">No owner</span>}</td>
      <td className={cell}>
        {health ? <HealthBadge health={health} /> : <span className="text-text-tertiary">No updates</span>}
      </td>
      <td className={`${cell} tabular-nums`}>{row.projects}</td>
      <td className={`${cell} tabular-nums`}>{progressSentence(row)}</td>
      <td className={cell}>
        {dayLabel(initiative.target_date) ?? <span className="text-text-tertiary">No date</span>}
      </td>
    </tr>
  );
}
