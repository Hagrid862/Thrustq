'use client';

import { uuid7 } from '../lib/local-db/uuid7';
import { sendOverviewMutation } from '../lib/project/overview';
import { useProjectUpdates } from '../lib/store';
import { useConnectionGuard, useSyncEngine } from '../lib/sync/provider';
import { ProjectUpdateComments } from './project-update-comments';
import { Updates } from './updates';

type Props = {
  projectId: string;
  /** The project is archived: the updates are read, not changed. */
  readOnly: boolean;
  /** An owner or admin deletes anyone's update. */
  manages: boolean;
};

/**
 * The updates of a project (#696). The newest one's health is the project's. Anyone who sees the project posts one; its
 * author edits it; its author or an owner or admin deletes it. All three need a connection. Under each are its
 * reactions and comments (#775).
 */
export function ProjectUpdates({ projectId, readOnly, manages }: Props) {
  const engine = useSyncEngine();
  const { unavailable } = useConnectionGuard();
  const updates = useProjectUpdates(projectId);
  return (
    <Updates
      headingId="project-updates-heading"
      listLabel="Project updates"
      label="Project update"
      placeholder="How is the project going?"
      updates={updates}
      unavailable={unavailable}
      readOnly={readOnly}
      manages={manages}
      onPost={(health, body) =>
        sendOverviewMutation(engine, 'project_update.create', { id: uuid7(), project_id: projectId, health, body })
      }
      onEdit={(id, health, body) =>
        sendOverviewMutation(engine, 'project_update.edit', { project_update_id: id, health, body })
      }
      onDelete={(id) => sendOverviewMutation(engine, 'project_update.delete', { project_update_id: id })}
      renderBelow={(updateId, authorName) => (
        <ProjectUpdateComments updateId={updateId} authorName={authorName} readOnly={readOnly} manages={manages} />
      )}
    />
  );
}
