'use client';

import { MARKDOWN_MAX_LENGTH, type ProjectHealth, type SyncRow } from '@thrustq/shared';
import { useRef, useState } from 'react';
import { useRelativeTime } from '../lib/issue/use-now';
import { fullDate } from '../lib/list/format-date';
import { uuid7 } from '../lib/local-db/uuid7';
import { healthNames } from '../lib/project/health';
import { PROJECT_HEALTHS, sendOverviewMutation } from '../lib/project/overview';
import { personLabel, useProjectUpdates, useUser } from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { Avatar } from './avatar';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { HealthBadge } from './health-badge';
import { LazyMarkdown } from './lazy-markdown';
import { MarkdownEditor } from './markdown-editor';
import { ProjectUpdateComments } from './project-update-comments';
import { SegmentedControl } from './segmented-control';

const healthOptions = PROJECT_HEALTHS.map((value) => ({ value, label: healthNames[value] }));

type Props = {
  projectId: string;
  /** The project is archived: the updates are read, not changed. */
  readOnly: boolean;
  /** An owner deletes anyone's update. */
  owner: boolean;
};

/**
 * The updates of a project (#696), newest first: how it is going, in words and as On track, At risk or Off track. The
 * newest one's health is the project's. Anyone who sees the project posts one; its author edits it; its author or an
 * owner deletes it. All three need a connection. Under each are its reactions and comments (#775).
 */
export function ProjectUpdates({ projectId, readOnly, owner }: Props) {
  const updates = useProjectUpdates(projectId);
  return (
    <section aria-labelledby="project-updates-heading" className="flex flex-col gap-8">
      <h2 id="project-updates-heading" className="text-section text-text-primary">
        Updates
      </h2>
      {!readOnly && <NewUpdate projectId={projectId} />}
      {updates.length === 0 ? (
        <p className="text-body text-text-tertiary">No updates yet.</p>
      ) : (
        <ul aria-label="Project updates" className="flex flex-col gap-12">
          {updates.map((update) => (
            <UpdateEntry key={update.id} update={update} readOnly={readOnly} owner={owner} />
          ))}
        </ul>
      )}
    </section>
  );
}

function NewUpdate({ projectId }: { projectId: string }) {
  const engine = useSyncEngine();
  // A new key empties the form after each update posted.
  const [posted, setPosted] = useState(0);
  return (
    <UpdateForm
      key={posted}
      initial={{ health: 'on_track', body: '' }}
      submitLabel="Post update"
      onSubmit={async (health, body) => {
        const failure = await sendOverviewMutation(engine, 'project_update.create', {
          id: uuid7(),
          project_id: projectId,
          health,
          body,
        });
        if (!failure) setPosted((count) => count + 1);
        return failure;
      }}
    />
  );
}

function UpdateForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: { health: ProjectHealth; body: string };
  submitLabel: string;
  /** Answers what went wrong, or `null`. */
  onSubmit: (health: ProjectHealth, body: string) => Promise<string | null>;
  onCancel?: () => void;
}) {
  const { unavailable } = useConnectionGuard();
  const [health, setHealth] = useState(initial.health);
  const [body, setBody] = useState(initial.body);
  const sending = useRef(false);
  const empty = body.trim() === '';

  const submit = async () => {
    if (sending.current || unavailable || empty) return;
    if (body.length > MARKDOWN_MAX_LENGTH) {
      toast('This update is too long.');
      return;
    }
    sending.current = true;
    try {
      const failure = await onSubmit(health, body);
      if (failure) toast(failure);
    } finally {
      sending.current = false;
    }
  };

  return (
    <div className="flex flex-col gap-8">
      <SegmentedControl label="Health" options={healthOptions} value={health} onValueChange={setHealth} />
      <MarkdownEditor
        aria-label="Project update"
        placeholder="How is the project going?"
        value={body}
        onChange={setBody}
        onSubmit={() => void submit()}
      />
      <div className="flex items-center gap-8">
        <Button size="small" aria-disabled={unavailable || empty ? true : undefined} onClick={() => void submit()}>
          {submitLabel}
        </Button>
        {onCancel && (
          <Button size="small" variant="text" onClick={onCancel}>
            Cancel
          </Button>
        )}
        {unavailable && <p className="text-small text-text-tertiary">{unavailable}</p>}
      </div>
    </div>
  );
}

function UpdateEntry({
  update,
  readOnly,
  owner,
}: {
  update: SyncRow<'project_update'>;
  readOnly: boolean;
  owner: boolean;
}) {
  const engine = useSyncEngine();
  const me = useSyncIdentity()?.userId;
  const { unavailable } = useConnectionGuard();
  const author = useUser(update.author_id);
  const ago = useRelativeTime(update.created_at);
  const [editing, setEditing] = useState(false);
  const name = author ? personLabel(author) : 'Someone';
  const mine = update.author_id === me;

  const remove = async () => {
    const failure = await sendOverviewMutation(engine, 'project_update.delete', { project_update_id: update.id });
    if (!failure) return;
    toast(failure);
    throw new Error(failure);
  };

  return (
    <li className="flex flex-col gap-8 rounded-8 border border-border-default p-12">
      <div className="flex flex-wrap items-center gap-8">
        <Avatar aria-hidden name={name} userId={update.author_id} size={18} />
        <span className="text-body-medium text-text-primary">{name}</span>
        <HealthBadge health={update.health} />
        <time
          dateTime={update.created_at}
          title={fullDate(update.created_at)}
          className="text-small text-text-tertiary"
        >
          {ago}
        </time>
        {update.edited_at && <span className="text-small text-text-tertiary">(edited)</span>}
        <span className="flex-1" />
        {!readOnly && mine && !editing && (
          <Button size="small" aria-label={`Edit the update by ${name}`} onClick={() => setEditing(true)}>
            Edit
          </Button>
        )}
        {!readOnly && (mine || owner) && (
          <ConfirmDialog
            title="Delete this update?"
            confirmLabel="Delete update"
            tone="danger"
            unavailable={unavailable ?? undefined}
            onConfirm={remove}
            trigger={
              <Button size="small" variant="danger-text" aria-label={`Delete the update by ${name}`}>
                Delete
              </Button>
            }
          >
            It can’t be brought back.
          </ConfirmDialog>
        )}
      </div>
      {editing ? (
        <UpdateForm
          initial={{ health: update.health, body: update.body }}
          submitLabel="Save update"
          onCancel={() => setEditing(false)}
          onSubmit={async (health, body) => {
            const failure = await sendOverviewMutation(engine, 'project_update.edit', {
              project_update_id: update.id,
              health,
              body,
            });
            if (!failure) setEditing(false);
            return failure;
          }}
        />
      ) : (
        <LazyMarkdown>{update.body}</LazyMarkdown>
      )}
      <ProjectUpdateComments updateId={update.id} authorName={name} readOnly={readOnly} owner={owner} />
    </li>
  );
}
