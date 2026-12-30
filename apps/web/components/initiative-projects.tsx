'use client';

import { ProgressBar } from '@lurtia/lurt';
import { IconPlus, IconX } from '@tabler/icons-react';
import Link from 'next/link';
import { useRef } from 'react';
import { sendInitiativeMutation } from '../lib/initiative/initiative-mutations';
import { type InitiativeProjectRow, selectAddableProjects, selectInitiativeProjects } from '../lib/initiative/select';
import { dayLabel, progressSentence } from '../lib/project/format';
import { useProjectLabel } from '../lib/project/use-project-label';
import { routes } from '../lib/routes';
import { useQuery } from '../lib/store';
import { useConnectionGuard, useSyncEngine } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { Appear } from './appear';
import { Button } from './button';
import { FoldList } from './fold-list';
import { HealthBadge } from './health-badge';
import { Picker } from './picker';
import { ProjectGlyph } from './project-icon';
import { RowMenu } from './row-menu';
import { SectionHeading } from './section-heading';

type Props = { workspace: string; initiativeId: string; userId: string };

/**
 * The projects of an initiative that the person sees (#709), each with its health, progress and target date. A project
 * is added or removed by someone who sees it, with a connection.
 */
export function InitiativeProjects({ workspace, initiativeId, userId }: Props) {
  const rows = useQuery(`initiative-projects:${initiativeId}:${userId}`, (query) =>
    selectInitiativeProjects(query, initiativeId, userId),
  );
  return (
    <section aria-labelledby="initiative-projects-heading" className="flex flex-col">
      <SectionHeading id="initiative-projects-heading" title="Projects" count={rows.length}>
        <AddProject initiativeId={initiativeId} userId={userId} />
      </SectionHeading>
      <Appear>
        {rows.length === 0 && (
          <div className="motion-fold">
            <p className="text-body text-text-tertiary">No projects.</p>
          </div>
        )}
      </Appear>
      {/* Out to the edge of the column, so the text of a row lines up with the heading and its hover fill has room. */}
      <FoldList
        aria-label="Projects of the initiative"
        className="-mx-2 my-0 list-none p-0"
        items={rows}
        keyOf={(row) => row.project.id}
      >
        {(row) => <ProjectRow workspace={workspace} initiativeId={initiativeId} row={row} />}
      </FoldList>
    </section>
  );
}

function ProjectRow({
  workspace,
  initiativeId,
  row,
}: {
  workspace: string;
  initiativeId: string;
  row: InitiativeProjectRow;
}) {
  const engine = useSyncEngine();
  const { unavailable } = useConnectionGuard();
  const { project, health } = row;
  const label = useProjectLabel()(project);
  const remove = async () => {
    if (unavailable) return;
    const failure = await sendInitiativeMutation(engine, 'initiative.remove_project', {
      initiative_id: initiativeId,
      project_id: project.id,
    });
    if (failure) toast(failure);
  };
  return (
    <div className="flex min-h-menu-item items-center gap-3 rounded-lg px-2 py-1 motion-state hover:bg-surface-hover">
      {/* On a phone what doesn't fit beside the name goes under it, and "Remove" keeps its place at the end. */}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="flex min-w-32 flex-1 items-center gap-2">
          <ProjectGlyph project={project} />
          <Link
            href={routes.projectOverview(workspace, project.prefix)}
            className="truncate rounded-xs text-body text-text-primary outline-offset-2 hover:underline"
          >
            {label}
          </Link>
          {project.archived_at !== null && <span className="text-small text-text-tertiary">Archived</span>}
        </span>
        <span className="flex w-18 shrink-0">
          {health ? <HealthBadge health={health} /> : <span className="text-small text-text-tertiary">No updates</span>}
        </span>
        <span className="flex shrink-0 items-center gap-3">
          <ProgressBar
            aria-label={`Progress of ${label}`}
            aria-valuetext={progressSentence(row)}
            value={row.total === 0 ? 0 : Math.round((row.done / row.total) * 100)}
            className="w-22 max-sm:w-15"
          />
          <span className="w-32 text-small text-text-tertiary tabular-nums">{progressSentence(row)}</span>
        </span>
        <span className="w-22 shrink-0 text-right text-small text-text-tertiary max-md:text-left">
          {dayLabel(project.target_date) ?? 'No date'}
        </span>
      </div>
      <RowMenu
        label={`Actions for ${label}`}
        items={[
          {
            id: 'remove',
            label: 'Remove from initiative',
            icon: IconX,
            disabled: Boolean(unavailable),
            disabledReason: unavailable,
            onSelect: () => void remove(),
          },
        ]}
      />
    </div>
  );
}

function AddProject({ initiativeId, userId }: { initiativeId: string; userId: string }) {
  const engine = useSyncEngine();
  const { unavailable } = useConnectionGuard();
  const addable = useQuery(`initiative-addable:${initiativeId}:${userId}`, (query) =>
    selectAddableProjects(query, initiativeId, userId),
  );
  const label = useProjectLabel();
  const sending = useRef(false);

  const add = async (projectId: string) => {
    if (sending.current || unavailable) return;
    sending.current = true;
    const failure = await sendInitiativeMutation(engine, 'initiative.add_project', {
      initiative_id: initiativeId,
      project_id: projectId,
    });
    sending.current = false;
    if (failure) toast(failure);
  };

  // The button goes once there is nothing left to add.
  if (addable.length === 0) return null;
  return (
    <Picker
      label="Add a project"
      placeholder="Add a project…"
      value={null}
      onValueChange={(id) => id && void add(id)}
      items={addable.map((project) => ({
        value: project.id,
        label: project.archived_at === null ? label(project) : `${label(project)} (archived)`,
        leading: <ProjectGlyph project={project} />,
        disabled: Boolean(unavailable),
      }))}
      footnote={unavailable}
      trigger={
        <Button size="small" variant="text" icon={IconPlus}>
          Add project
        </Button>
      }
    />
  );
}
