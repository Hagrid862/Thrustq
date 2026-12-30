'use client';

import { IconPlus, IconX } from '@tabler/icons-react';
import Link from 'next/link';
import { useRef } from 'react';
import { sendInitiativeMutation } from '../lib/initiative/initiative-mutations';
import { selectProjectInitiatives } from '../lib/initiative/select';
import { initiativeStatusNames } from '../lib/initiative/status';
import { routes } from '../lib/routes';
import { useQuery } from '../lib/store';
import { useConnectionGuard, useSyncEngine } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { Appear } from './appear';
import { Button } from './button';
import { FoldList } from './fold-list';
import { Picker } from './picker';
import { ProjectGlyph } from './project-icon';
import { RowMenu } from './row-menu';
import { SectionHeading } from './section-heading';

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
    if (sending.current || unavailable || !id) return;
    sending.current = true;
    const failure = await sendInitiativeMutation(engine, name, { initiative_id: id, project_id: projectId });
    sending.current = false;
    if (failure) toast(failure);
  };

  if (joined.length === 0 && (readOnly || others.length === 0)) return null;
  return (
    <section aria-labelledby="project-initiatives-heading" className="flex flex-col">
      <SectionHeading id="project-initiatives-heading" title="Initiatives" count={joined.length}>
        {!readOnly && others.length > 0 && (
          <Picker
            label="Add to an initiative"
            placeholder="Add to an initiative…"
            value={null}
            onValueChange={(id) => id && void send('initiative.add_project', id)}
            items={others.map((initiative) => ({
              value: initiative.id,
              label: initiative.name,
              leading: <ProjectGlyph project={initiative} />,
              disabled: Boolean(unavailable),
            }))}
            footnote={unavailable}
            trigger={
              <Button size="small" variant="text" icon={IconPlus}>
                Add to initiative
              </Button>
            }
          />
        )}
      </SectionHeading>
      <Appear>
        {joined.length === 0 && (
          <div className="motion-fold">
            <p className="text-body text-text-tertiary">Not in an initiative.</p>
          </div>
        )}
      </Appear>
      <FoldList
        aria-label="Initiatives of the project"
        className="-mx-2 pt-1"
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
          </div>
        )}
      </FoldList>
    </section>
  );
}
