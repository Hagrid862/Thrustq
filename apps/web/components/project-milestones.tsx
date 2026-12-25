'use client';

import { MARKDOWN_MAX_LENGTH, nameSchema, type SyncRow } from '@thrustq/shared';
import { type FormEvent, useRef, useState } from 'react';
import { uuid7 } from '../lib/local-db/uuid7';
import { dayLabel, progressSentence } from '../lib/project/format';
import { sendOverviewMutation } from '../lib/project/overview';
import { useMilestoneProgress, useMilestonesOf } from '../lib/store';
import { useConnectionGuard, useSyncEngine } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { LazyMarkdown } from './lazy-markdown';
import { MarkdownEditor } from './markdown-editor';
import { TextInput } from './text-input';

type Props = {
  projectId: string;
  /** The project is archived: the milestones are read, not changed. */
  readOnly: boolean;
};

/**
 * The milestones of a project (#696): each with its target date and progress, the earliest first. Anyone who sees the
 * project adds, renames, describes and deletes them, with a connection (`milestone.*` are online). Deleting one keeps
 * its issues.
 */
export function ProjectMilestones({ projectId, readOnly }: Props) {
  const milestones = useMilestonesOf(projectId);
  return (
    <section aria-labelledby="project-milestones-heading" className="flex flex-col gap-8">
      <h2 id="project-milestones-heading" className="text-section text-text-primary">
        Milestones
      </h2>
      {milestones.length === 0 ? (
        <p className="text-body text-text-tertiary">No milestones.</p>
      ) : (
        <ul aria-label="Milestones" className="flex flex-col gap-2">
          {milestones.map((milestone) => (
            <MilestoneRow key={milestone.id} milestone={milestone} readOnly={readOnly} />
          ))}
        </ul>
      )}
      {!readOnly && <AddMilestone projectId={projectId} />}
    </section>
  );
}

/** A name the server takes, else what to say. */
function nameProblem(name: string): string | null {
  return nameSchema.safeParse(name).success ? null : 'Enter a name of 80 characters or fewer.';
}

function MilestoneRow({ milestone, readOnly }: { milestone: SyncRow<'milestone'>; readOnly: boolean }) {
  const engine = useSyncEngine();
  const { unavailable } = useConnectionGuard();
  const progress = useMilestoneProgress(milestone.id);
  // The values the edit form opened with; `null` while the row is not being edited.
  const [editing, setEditing] = useState<{ name: string; date: string; description: string } | null>(null);
  const percent = progress.total === 0 ? 0 : Math.round((progress.done / progress.total) * 100);

  const remove = async () => {
    const failure = await sendOverviewMutation(engine, 'milestone.delete', { milestone_id: milestone.id });
    if (!failure) return;
    toast(failure);
    throw new Error(failure);
  };

  if (editing) {
    return (
      <li className="py-6">
        <MilestoneForm
          initial={editing}
          submitLabel="Save milestone"
          onCancel={() => setEditing(null)}
          onSubmit={async (name, date, description) => {
            // Only what was changed here, so a change someone else made to another field stays.
            const change = {
              ...(name !== editing.name && { name }),
              ...(date !== (editing.date || null) && { target_date: date }),
              ...(description !== editing.description && { description }),
            };
            const failure =
              Object.keys(change).length === 0
                ? null
                : await sendOverviewMutation(engine, 'milestone.update', { milestone_id: milestone.id, ...change });
            if (!failure) setEditing(null);
            return failure;
          }}
        />
      </li>
    );
  }
  return (
    <li className="flex flex-wrap items-center gap-12 rounded-8 py-6">
      <span className="min-w-0 flex-1 truncate text-body text-text-primary max-md:basis-full">{milestone.name}</span>
      <span className="text-small text-text-tertiary">{dayLabel(milestone.target_date) ?? 'No date'}</span>
      <progress
        aria-label={`Progress of ${milestone.name}`}
        aria-valuetext={progressSentence(progress)}
        max={100}
        value={percent}
        className="h-6 w-88 appearance-none overflow-hidden rounded-full bg-surface-selected [&::-moz-progress-bar]:bg-accent-button [&::-webkit-progress-bar]:bg-surface-selected [&::-webkit-progress-value]:bg-accent-button"
      />
      <span className="min-w-88 text-small text-text-tertiary tabular-nums">{progressSentence(progress)}</span>
      {!readOnly && (
        <span className="flex items-center gap-8">
          <Button
            size="small"
            aria-label={`Edit ${milestone.name}`}
            onClick={() =>
              setEditing({
                name: milestone.name,
                date: milestone.target_date ?? '',
                description: milestone.description ?? '',
              })
            }
          >
            Edit
          </Button>
          <ConfirmDialog
            title={`Delete ${milestone.name}?`}
            confirmLabel="Delete milestone"
            tone="danger"
            unavailable={unavailable ?? undefined}
            onConfirm={remove}
            trigger={
              <Button size="small" variant="danger-text" aria-label={`Delete ${milestone.name}`}>
                Delete
              </Button>
            }
          >
            Its issues stay in the project, without a milestone.
          </ConfirmDialog>
        </span>
      )}
      {milestone.description?.trim() && (
        <div className="w-full">
          <LazyMarkdown>{milestone.description}</LazyMarkdown>
        </div>
      )}
    </li>
  );
}

function AddMilestone({ projectId }: { projectId: string }) {
  const engine = useSyncEngine();
  // A new key empties the form after each milestone added.
  const [added, setAdded] = useState(0);
  return (
    <MilestoneForm
      key={added}
      initial={{ name: '', date: '' }}
      submitLabel="Add milestone"
      onSubmit={async (name, date) => {
        const failure = await sendOverviewMutation(engine, 'milestone.create', {
          id: uuid7(),
          project_id: projectId,
          name,
          target_date: date,
        });
        if (!failure) setAdded((count) => count + 1);
        return failure;
      }}
    />
  );
}

function MilestoneForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  /** With a `description` the form has a Markdown field for it: the edit form, so adding stays one line. */
  initial: { name: string; date: string; description?: string };
  submitLabel: string;
  /** Answers what went wrong, or `null`. */
  onSubmit: (name: string, date: string | null, description: string) => Promise<string | null>;
  onCancel?: () => void;
}) {
  const { unavailable } = useConnectionGuard();
  const [name, setName] = useState(initial.name);
  const [date, setDate] = useState(initial.date);
  const [description, setDescription] = useState(initial.description ?? '');
  const [error, setError] = useState<string | null>(null);
  // The state updates after the render; the ref stops a second submit in the same tick.
  const sending = useRef(false);

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (sending.current || unavailable) return;
    const problem =
      nameProblem(name) ?? (description.length > MARKDOWN_MAX_LENGTH ? 'This description is too long.' : null);
    setError(problem);
    if (problem) return;
    sending.current = true;
    try {
      const failure = await onSubmit(name.trim(), date || null, description);
      if (failure) toast(failure);
    } finally {
      sending.current = false;
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-8">
      <div className="flex flex-wrap items-center gap-8">
        <TextInput
          aria-label="Milestone name"
          placeholder="Milestone name"
          autoComplete="off"
          value={name}
          onChange={(event) => setName(event.target.value)}
          className="min-w-160 flex-1"
        />
        <TextInput
          type="date"
          aria-label="Milestone target date"
          value={date}
          onChange={(event) => setDate(event.target.value)}
          className="w-160"
        />
        <Button type="submit" aria-disabled={unavailable ? true : undefined} className="min-h-input max-md:h-44">
          {submitLabel}
        </Button>
        {onCancel && (
          <Button variant="text" onClick={onCancel} className="min-h-input max-md:h-44">
            Cancel
          </Button>
        )}
      </div>
      {initial.description !== undefined && (
        <MarkdownEditor
          aria-label="Milestone description"
          placeholder="What is this milestone about?"
          value={description}
          onChange={setDescription}
          onSubmit={() => void submit()}
        />
      )}
      {error && (
        <p role="alert" className="text-small text-danger-text">
          {error}
        </p>
      )}
    </form>
  );
}
