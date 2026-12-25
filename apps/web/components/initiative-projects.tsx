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
import { Button } from './button';
import { Field } from './field';
import { HealthBadge } from './health-badge';
import { ProjectGlyph } from './project-icon';
import { Select } from './select';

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
    <section aria-labelledby="initiative-projects-heading" className="flex flex-col gap-8">
      <h2 id="initiative-projects-heading" className="text-section text-text-primary">
        Projects
      </h2>
      {rows.length === 0 ? (
        <p className="text-body text-text-tertiary">No projects.</p>
      ) : (
        <ul aria-label="Projects of the initiative" className="flex flex-col">
          {rows.map((row) => (
            <ProjectRow key={row.project.id} workspace={workspace} initiativeId={initiativeId} row={row} />
          ))}
        </ul>
      )}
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
    <li className="flex flex-wrap items-center gap-12 py-8">
      <span className="flex min-w-160 flex-1 items-center gap-8">
        <ProjectGlyph project={project} />
        <Link
          href={routes.projectOverview(workspace, project.prefix)}
          className="touch-target min-w-0 rounded-4 text-body text-text-primary outline-offset-2 hover:underline"
        >
          <span className="block truncate">{label}</span>
        </Link>
        {project.archived_at !== null && <span className="text-small text-text-tertiary">Archived</span>}
      </span>
      {health ? <HealthBadge health={health} /> : <span className="text-small text-text-tertiary">No updates</span>}
      <span className="text-small text-text-tertiary tabular-nums">{progressSentence(row)}</span>
      {project.target_date && (
        <span className="text-small text-text-tertiary">Target {dayLabel(project.target_date)}</span>
      )}
      <Button
        size="small"
        className="max-md:ml-auto"
        aria-label={`Remove ${label} from the initiative`}
        aria-disabled={unavailable ? true : undefined}
        onClick={() => void remove()}
      >
        Remove
      </Button>
    </li>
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

  if (addable.length === 0) return null;
  return (
    <div className="flex flex-wrap items-end gap-8">
      <Field label="Add a project" className="w-240">
        <Select value={projectId} onChange={(event) => setChosen(event.target.value)}>
          <option value="">Choose a project</option>
          {addable.map((project) => (
            <option key={project.id} value={project.id}>
              {project.archived_at === null ? label(project) : `${label(project)} (archived)`}
            </option>
          ))}
        </Select>
      </Field>
      <Button
        className="min-h-input max-md:h-44"
        aria-disabled={unavailable || !projectId ? true : undefined}
        onClick={() => void add()}
      >
        Add project
      </Button>
      {unavailable && <p className="text-small text-text-tertiary">{unavailable}</p>}
    </div>
  );
}
