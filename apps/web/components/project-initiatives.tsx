'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { sendInitiativeMutation } from '../lib/initiative/initiative-mutations';
import { selectProjectInitiatives } from '../lib/initiative/select';
import { initiativeStatusNames } from '../lib/initiative/status';
import { routes } from '../lib/routes';
import { useQuery } from '../lib/store';
import { useConnectionGuard, useSyncEngine } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { Button } from './button';
import { Field } from './field';
import { ProjectGlyph } from './project-icon';
import { Select } from './select';

/**
 * The initiatives a project is in (#709), on its overview: whoever sees the project adds it to one and takes it out,
 * with a connection. A workspace without an initiative shows nothing.
 */
export function ProjectInitiatives({
  workspace,
  projectId,
  readOnly,
}: {
  workspace: string;
  projectId: string;
  readOnly: boolean;
}) {
  const engine = useSyncEngine();
  const { unavailable } = useConnectionGuard();
  const { joined, others } = useQuery(`project-initiatives:${projectId}`, (query) =>
    selectProjectInitiatives(query, projectId),
  );
  const [chosen, setChosen] = useState('');
  const sending = useRef(false);
  // The one chosen may have been joined or deleted meanwhile.
  const initiativeId = others.some((initiative) => initiative.id === chosen) ? chosen : '';

  const send = async (name: 'initiative.add_project' | 'initiative.remove_project', id: string) => {
    if (sending.current || unavailable || !id) return;
    sending.current = true;
    const failure = await sendInitiativeMutation(engine, name, { initiative_id: id, project_id: projectId });
    sending.current = false;
    if (failure) toast(failure);
    else setChosen('');
  };

  if (joined.length === 0 && (readOnly || others.length === 0)) return null;
  return (
    <section aria-labelledby="project-initiatives-heading" className="flex flex-col gap-8">
      <h2 id="project-initiatives-heading" className="text-section text-text-primary">
        Initiatives
      </h2>
      {joined.length === 0 ? (
        <p className="text-body text-text-tertiary">Not in an initiative.</p>
      ) : (
        <ul aria-label="Initiatives of the project" className="flex flex-col">
          {joined.map((initiative) => (
            <li key={initiative.id} className="flex items-center gap-12 py-8">
              <span className="flex min-w-0 flex-1 items-center gap-8">
                <ProjectGlyph project={initiative} />
                <Link
                  href={routes.initiative(workspace, initiative.id)}
                  className="touch-target min-w-0 rounded-4 text-body text-text-primary outline-offset-2 hover:underline"
                >
                  <span className="block truncate">{initiative.name}</span>
                </Link>
              </span>
              <span className="text-small text-text-tertiary">{initiativeStatusNames[initiative.status]}</span>
              {!readOnly && (
                <Button
                  size="small"
                  aria-label={`Remove from ${initiative.name}`}
                  aria-disabled={unavailable ? true : undefined}
                  onClick={() => void send('initiative.remove_project', initiative.id)}
                >
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!readOnly && others.length > 0 && (
        <div className="flex flex-wrap items-end gap-8">
          <Field label="Add to an initiative" className="w-240">
            <Select value={initiativeId} onChange={(event) => setChosen(event.target.value)}>
              <option value="">Choose an initiative</option>
              {others.map((initiative) => (
                <option key={initiative.id} value={initiative.id}>
                  {initiative.name}
                </option>
              ))}
            </Select>
          </Field>
          <Button
            className="min-h-input max-md:h-44"
            aria-disabled={unavailable || !initiativeId ? true : undefined}
            onClick={() => void send('initiative.add_project', initiativeId)}
          >
            Add to initiative
          </Button>
        </div>
      )}
    </section>
  );
}
