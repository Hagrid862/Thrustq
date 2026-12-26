'use client';

import { IconTarget, IconX } from '@tabler/icons-react';
import Link from 'next/link';
import { useRef } from 'react';
import { sendInitiativeMutation } from '../lib/initiative/initiative-mutations';
import { selectProjectInitiatives } from '../lib/initiative/select';
import { initiativeStatusNames, initiativeStatusShapes } from '../lib/initiative/status';
import { routes } from '../lib/routes';
import { useQuery } from '../lib/store';
import { useConnectionGuard, useSyncEngine } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { AddPicker } from './add-picker';
import { EmptyBody } from './empty-state';
import { listCardClass, listLinkClass, listRowClass } from './list-card';
import { ProjectGlyph } from './project-icon';
import { RowMenu } from './row-menu';
import { sectionHeading } from './section-heading';
import { StatusIcon } from './status-icon';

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
  const sending = useRef(false);

  const send = async (name: 'initiative.add_project' | 'initiative.remove_project', id: string) => {
    if (sending.current || unavailable) return;
    sending.current = true;
    const failure = await sendInitiativeMutation(engine, name, { initiative_id: id, project_id: projectId });
    sending.current = false;
    if (failure) toast(failure);
  };

  if (joined.length === 0 && (readOnly || others.length === 0)) return null;
  const add = !readOnly && others.length > 0 && (
    <AddPicker
      label="Add to an initiative"
      text="Add to initiative"
      unavailable={unavailable}
      onAdd={(id) => void send('initiative.add_project', id)}
      items={others.map((initiative) => ({
        value: initiative.id,
        label: initiative.name,
        leading: <ProjectGlyph project={initiative} />,
      }))}
    />
  );
  return (
    <section aria-labelledby="project-initiatives-heading" className="flex flex-col gap-8">
      <div className="flex min-h-button items-center justify-between gap-8">
        <h2 id="project-initiatives-heading" className={sectionHeading}>
          Initiatives
        </h2>
        {joined.length > 0 && add}
      </div>
      {joined.length === 0 ? (
        <EmptyBody
          compact
          icon={IconTarget}
          sentence="Not in an initiative"
          hint="An initiative groups projects toward a goal."
        >
          {add}
        </EmptyBody>
      ) : (
        <ul aria-label="Initiatives of the project" className={listCardClass}>
          {joined.map((initiative) => (
            <li key={initiative.id} className={listRowClass}>
              <span className="flex min-w-0 flex-1 items-center gap-8">
                <ProjectGlyph project={initiative} />
                <Link href={routes.initiative(workspace, initiative.id)} className={listLinkClass}>
                  <span className="block truncate">{initiative.name}</span>
                </Link>
              </span>
              <span className="flex items-center gap-6 text-small text-text-tertiary">
                <StatusIcon status={initiativeStatusShapes[initiative.status]} aria-hidden />
                {initiativeStatusNames[initiative.status]}
              </span>
              {!readOnly && (
                <RowMenu
                  label={`Actions for ${initiative.name}`}
                  items={[
                    {
                      id: 'remove',
                      label: 'Remove from initiative',
                      icon: IconX,
                      disabled: Boolean(unavailable),
                      disabledReason: unavailable,
                      onSelect: () => void send('initiative.remove_project', initiative.id),
                    },
                  ]}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
