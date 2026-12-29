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
import { Appear } from './appear';
import { Button } from './button';
import { DropdownSelect } from './dropdown-select';
import { Field } from './field';
import { FoldList } from './fold-list';
import { ProjectGlyph } from './project-icon';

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
    <section aria-labelledby="project-initiatives-heading" className="flex flex-col gap-2">
      <h2 id="project-initiatives-heading" className="text-section text-text-primary">
        Initiatives
      </h2>
      <Appear>
        {joined.length === 0 && (
          <div className="motion-fold">
            <p className="text-body text-text-tertiary">Not in an initiative.</p>
          </div>
        )}
      </Appear>
      <FoldList
        aria-label="Initiatives of the project"
        className="-mx-2"
        items={joined}
        keyOf={(initiative) => initiative.id}
      >
        {(initiative) => (
          <div className="flex min-h-menu-item items-center gap-3 rounded-lg px-2 motion-state hover:bg-surface-hover max-md:min-h-11">
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <ProjectGlyph project={initiative} />
              <Link
                href={routes.initiative(workspace, initiative.id)}
                className="truncate rounded-xs text-body text-text-primary outline-offset-2 hover:underline"
              >
                {initiative.name}
              </Link>
            </span>
            <span className="text-small text-text-tertiary">{initiativeStatusNames[initiative.status]}</span>
            {!readOnly && (
              <Button
                size="small"
                variant="text"
                aria-label={`Remove from ${initiative.name}`}
                aria-disabled={unavailable ? true : undefined}
                onClick={() => void send('initiative.remove_project', initiative.id)}
              >
                Remove
              </Button>
            )}
          </div>
        )}
      </FoldList>
      {!readOnly && others.length > 0 && (
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Add to an initiative" className="w-60">
            <DropdownSelect
              value={initiativeId || null}
              placeholder="Choose an initiative"
              onValueChange={setChosen}
              options={others.map((initiative) => ({
                value: initiative.id,
                label: initiative.name,
                leading: <ProjectGlyph project={initiative} />,
              }))}
            />
          </Field>
          {/* Lower than the field: on its middle line. */}
          <Button
            className="my-1 max-md:my-1.5"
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
