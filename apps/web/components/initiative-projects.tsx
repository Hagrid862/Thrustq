'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { sendInitiativeMutation } from '../lib/initiative/initiative-mutations';
import { type InitiativeProjectRow, selectAddableProjects, selectInitiativeProjects } from '../lib/initiative/select';
import { dayLabel, progressSentence } from '../lib/project/format';
import { useProjectLabel } from '../lib/project/use-project-label';
import { routes } from '../lib/routes';
import { useQuery } from '../lib/store';
import { useConnectionGuard, useSyncEngine } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { Appear, Fold } from './appear';
import { Button } from './button';
import { DropdownSelect } from './dropdown-select';
import { Field } from './field';
import { FoldList } from './fold-list';
import { HealthBadge } from './health-badge';
import { ProjectGlyph } from './project-icon';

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
    <section aria-labelledby="initiative-projects-heading" className="flex flex-col gap-2">
      <h2 id="initiative-projects-heading" className="text-section text-text-primary">
        Projects
      </h2>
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
      <AddProject initiativeId={initiativeId} userId={userId} />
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
        {health ? <HealthBadge health={health} /> : <span className="text-small text-text-tertiary">No updates</span>}
        <span className="text-small text-text-tertiary tabular-nums">{progressSentence(row)}</span>
        {project.target_date && (
          <span className="text-small text-text-tertiary">Target {dayLabel(project.target_date)}</span>
        )}
      </div>
      <Button
        size="small"
        variant="text"
        aria-label={`Remove ${label} from the initiative`}
        aria-disabled={unavailable ? true : undefined}
        onClick={() => void remove()}
      >
        Remove
      </Button>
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
  const [chosen, setChosen] = useState('');
  const sending = useRef(false);
  // The one chosen may have been added meanwhile, or no longer be visible.
  const projectId = addable.some((project) => project.id === chosen) ? chosen : '';

  const add = async () => {
    if (sending.current || unavailable || !projectId) return;
    sending.current = true;
    const failure = await sendInitiativeMutation(engine, 'initiative.add_project', {
      initiative_id: initiativeId,
      project_id: projectId,
    });
    sending.current = false;
    if (failure) toast(failure);
    else setChosen('');
  };

  // The field goes once there is nothing left to add.
  return (
    <Fold>
      {addable.length > 0 && (
        <div className="flex flex-wrap items-end gap-2 pt-1">
          <Field label="Add a project" className="w-60">
            <DropdownSelect
              value={projectId || null}
              placeholder="Choose a project"
              onValueChange={setChosen}
              options={addable.map((project) => ({
                value: project.id,
                label: project.archived_at === null ? label(project) : `${label(project)} (archived)`,
                leading: <ProjectGlyph project={project} />,
              }))}
            />
          </Field>
          {/* Lower than the field: on its middle line. */}
          <Button
            className="my-1 max-md:my-1.5"
            aria-disabled={unavailable || !projectId ? true : undefined}
            onClick={() => void add()}
          >
            Add project
          </Button>
          {unavailable && <p className="text-small text-text-tertiary">{unavailable}</p>}
        </div>
      )}
    </Fold>
  );
}
