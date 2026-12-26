'use client';

import { IconFolder, IconX } from '@tabler/icons-react';
import Link from 'next/link';
import { useRef } from 'react';
import { cx } from '../lib/cx';
import { sendInitiativeMutation } from '../lib/initiative/initiative-mutations';
import { type InitiativeProjectRow, selectAddableProjects, selectInitiativeProjects } from '../lib/initiative/select';
import { dayLabel, progressSentence } from '../lib/project/format';
import { useProjectLabel } from '../lib/project/use-project-label';
import { routes } from '../lib/routes';
import { useQuery } from '../lib/store';
import { useConnectionGuard, useSyncEngine } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { AddPicker } from './add-picker';
import { EmptyBody } from './empty-state';
import { HealthBadge } from './health-badge';
import { listCardClass, listLinkClass, listMetaClass, listRowClass } from './list-card';
import { ProgressBar } from './progress-bar';
import { ProjectGlyph } from './project-icon';
import { RowMenu } from './row-menu';
import { sectionHeading } from './section-heading';

type Props = { workspace: string; initiativeId: string; userId: string };

/**
 * The projects of an initiative that the person sees (#709), each with its health, progress and target date. A project
 * is added or removed by someone who sees it, with a connection; removing is in the row's "…" menu.
 */
export function InitiativeProjects({ workspace, initiativeId, userId }: Props) {
  const engine = useSyncEngine();
  const { unavailable } = useConnectionGuard();
  const rows = useQuery(`initiative-projects:${initiativeId}:${userId}`, (query) =>
    selectInitiativeProjects(query, initiativeId, userId),
  );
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

  const addProject = addable.length > 0 && (
    <AddPicker
      label="Add a project"
      text="Add project"
      unavailable={unavailable}
      onAdd={(projectId) => void add(projectId)}
      items={addable.map((project) => ({
        value: project.id,
        label: project.archived_at === null ? label(project) : `${label(project)} (archived)`,
        leading: <ProjectGlyph project={project} />,
      }))}
    />
  );

  return (
    <section aria-labelledby="initiative-projects-heading" className="flex flex-col gap-8">
      <div className="flex min-h-button items-center justify-between gap-8">
        <h2 id="initiative-projects-heading" className={sectionHeading}>
          Projects
        </h2>
        {rows.length > 0 && addProject}
      </div>
      {rows.length === 0 ? (
        <EmptyBody compact icon={IconFolder} sentence="No projects yet" hint="Add the projects that work toward it.">
          {addProject}
        </EmptyBody>
      ) : (
        <ul aria-label="Projects of the initiative" className={cx('@container', listCardClass)}>
          {rows.map((row) => (
            <ProjectRow key={row.project.id} workspace={workspace} initiativeId={initiativeId} row={row} />
          ))}
        </ul>
      )}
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
    <li className={listRowClass}>
      <span className="flex min-w-0 flex-1 items-center gap-8">
        <ProjectGlyph project={project} />
        <Link href={routes.projectOverview(workspace, project.prefix)} className={listLinkClass}>
          <span className="block truncate">{label}</span>
        </Link>
        {project.archived_at !== null && <span className="text-small text-text-tertiary">Archived</span>}
      </span>
      {/* In a wide list each value has its own width, so they stand in columns from row to row. */}
      <span className={listMetaClass}>
        <span className="flex @min-[640px]:w-80">
          {health ? <HealthBadge health={health} /> : <span className="text-small text-text-tertiary">No updates</span>}
        </span>
        <ProgressBar label={`Progress of ${label}`} done={row.done} total={row.total} />
        <span className="min-w-88 text-small text-text-tertiary tabular-nums @min-[640px]:min-w-128">
          {progressSentence(row)}
        </span>
        <span className="text-small text-text-tertiary tabular-nums empty:hidden @min-[640px]:w-128 @min-[640px]:empty:block">
          {project.target_date && `Target ${dayLabel(project.target_date)}`}
        </span>
      </span>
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
    </li>
  );
}
