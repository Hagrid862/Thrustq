'use client';

import { IconFlag, IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import { MARKDOWN_MAX_LENGTH, nameSchema, type SyncRow } from '@thrustq/shared';
import { type FormEvent, useId, useRef, useState } from 'react';
import { uuid7 } from '../lib/local-db/uuid7';
import { dayLabel, progressSentence } from '../lib/project/format';
import { sendOverviewMutation } from '../lib/project/overview';
import { useMilestoneProgress, useMilestonesOf } from '../lib/store';
import { useConnectionGuard, useSyncEngine } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { useFocusOnceDrawn } from '../lib/use-focus-once-drawn';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { DateInput } from './date-picker';
import { EmptyBody } from './empty-state';
import { LazyMarkdown } from './lazy-markdown';
import { listCardClass } from './list-card';
import { MarkdownEditor } from './markdown-editor';
import { ProgressBar } from './progress-bar';
import { RowMenu } from './row-menu';
import { sectionHeading } from './section-heading';
import { TextInput } from './text-input';

type Props = {
  projectId: string;
  /** The project is archived: the milestones are read, not changed. */
  readOnly: boolean;
};

/**
 * The milestones of a project (#696): each with its target date and progress, the earliest first. Anyone who sees the
 * project adds, renames, describes and deletes them, with a connection (`milestone.*` are online). "Add milestone" opens
 * the form; Edit and Delete are in a milestone's "…" menu. Deleting one keeps its issues.
 */
export function ProjectMilestones({ projectId, readOnly }: Props) {
  const milestones = useMilestonesOf(projectId);
  const [adding, setAdding] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const focusOpener = useFocusOnceDrawn(opener);
  const close = () => {
    setAdding(false);
    focusOpener();
  };
  const add = !readOnly && !adding && (
    <Button ref={opener} size="small" icon={IconPlus} onClick={() => setAdding(true)}>
      Add milestone
    </Button>
  );
  return (
    <section aria-labelledby="project-milestones-heading" className="flex flex-col gap-8">
      <div className="flex min-h-button items-center justify-between gap-8">
        <h2 id="project-milestones-heading" className={sectionHeading}>
          Milestones
        </h2>
        {milestones.length > 0 && add}
      </div>
      {milestones.length === 0 ? (
        !adding && (
          <EmptyBody
            compact
            icon={IconFlag}
            sentence="No milestones yet"
            hint="Split the project into stages with dates."
          >
            {add}
          </EmptyBody>
        )
      ) : (
        <ul aria-label="Milestones" className={listCardClass}>
          {milestones.map((milestone) => (
            <MilestoneRow key={milestone.id} milestone={milestone} readOnly={readOnly} />
          ))}
        </ul>
      )}
      {!readOnly && adding && <AddMilestone projectId={projectId} onDone={close} />}
    </section>
  );
}

/** A name the server takes, else what to say. */
function nameProblem(name: string): string | null {
  if (nameSchema.safeParse(name).success) return null;
  return name.trim() === '' ? 'Enter a name.' : 'Use 80 characters or fewer.';
}

function MilestoneRow({ milestone, readOnly }: { milestone: SyncRow<'milestone'>; readOnly: boolean }) {
  const engine = useSyncEngine();
  const { unavailable } = useConnectionGuard();
  const progress = useMilestoneProgress(milestone.id);
  // The values the edit form opened with; `null` while the row is not being edited.
  const [editing, setEditing] = useState<{ name: string; date: string; description: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const actions = useRef<HTMLButtonElement>(null);
  const focusActions = useFocusOnceDrawn(actions);
  const stopEditing = () => {
    setEditing(null);
    focusActions();
  };

  const remove = async () => {
    const failure = await sendOverviewMutation(engine, 'milestone.delete', { milestone_id: milestone.id });
    if (!failure) return;
    toast(failure);
    throw new Error(failure);
  };

  if (editing) {
    return (
      <li className="p-8">
        <MilestoneForm
          initial={editing}
          submitLabel="Save milestone"
          onCancel={stopEditing}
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
            if (!failure) stopEditing();
            return failure;
          }}
        />
      </li>
    );
  }
  return (
    <li className="flex flex-wrap items-center gap-x-12 gap-y-4 border-border-default px-8 py-6 not-first:border-t">
      <span className="min-w-0 flex-1 truncate text-body-medium text-text-primary">{milestone.name}</span>
      {/* On a phone the date and the progress take a line of their own, under the name and its menu. Beside the name
          each has its own width, so they stand in columns from row to row, a milestone with no issues too. */}
      <span className="flex items-center gap-12 max-md:order-last max-md:basis-full">
        <span className="text-small text-text-tertiary tabular-nums md:min-w-88 md:text-right">
          {dayLabel(milestone.target_date) ?? 'No date'}
        </span>
        {progress.total > 0 ? (
          <ProgressBar label={`Progress of ${milestone.name}`} {...progress} />
        ) : (
          <span aria-hidden className="w-88 shrink-0 max-md:hidden" />
        )}
        <span className="min-w-88 text-small text-text-tertiary tabular-nums md:min-w-128">
          {progressSentence(progress)}
        </span>
      </span>
      {!readOnly && (
        <RowMenu
          ref={actions}
          label={`Actions for ${milestone.name}`}
          items={[
            {
              id: 'edit',
              label: 'Edit milestone',
              icon: IconPencil,
              onSelect: () =>
                setEditing({
                  name: milestone.name,
                  date: milestone.target_date ?? '',
                  description: milestone.description ?? '',
                }),
            },
            {
              id: 'delete',
              label: 'Delete milestone',
              icon: IconTrash,
              tone: 'danger',
              onSelect: () => setDeleting(true),
            },
          ]}
        />
      )}
      {milestone.description?.trim() && (
        <div className="order-last w-full">
          <LazyMarkdown>{milestone.description}</LazyMarkdown>
        </div>
      )}
      <ConfirmDialog
        title={`Delete ${milestone.name}?`}
        confirmLabel="Delete milestone"
        tone="danger"
        unavailable={unavailable ?? undefined}
        open={deleting}
        onOpenChange={setDeleting}
        returnFocus={actions}
        onConfirm={remove}
      >
        Its issues stay in the project, without a milestone.
      </ConfirmDialog>
    </li>
  );
}

function AddMilestone({ projectId, onDone }: { projectId: string; onDone: () => void }) {
  const engine = useSyncEngine();
  return (
    <div className="rounded-12 border border-transparent bg-surface-raised p-8 shadow-card">
      <MilestoneForm
        initial={{ name: '', date: '' }}
        submitLabel="Add milestone"
        onCancel={onDone}
        onSubmit={async (name, date) => {
          const failure = await sendOverviewMutation(engine, 'milestone.create', {
            id: uuid7(),
            project_id: projectId,
            name,
            target_date: date,
          });
          if (!failure) onDone();
          return failure;
        }}
      />
    </div>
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
  onCancel: () => void;
}) {
  const { unavailable } = useConnectionGuard();
  const [name, setName] = useState(initial.name);
  const [date, setDate] = useState(initial.date);
  const [description, setDescription] = useState(initial.description ?? '');
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const nameField = useRef<HTMLInputElement>(null);
  // The state updates after the render; the ref stops a second submit in the same tick.
  const sending = useRef(false);

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (sending.current || unavailable) return;
    const problem =
      nameProblem(name) ?? (description.length > MARKDOWN_MAX_LENGTH ? 'This description is too long.' : null);
    setError(problem);
    if (problem) {
      if (nameProblem(name)) nameField.current?.focus();
      return;
    }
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
          ref={nameField}
          aria-label="Milestone name"
          aria-invalid={error && nameProblem(name) ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          placeholder="Milestone name"
          // It opens from a button or a menu item that leaves with it: the field takes the focus.
          autoFocus
          autoComplete="off"
          value={name}
          onChange={(event) => setName(event.target.value)}
          className="min-w-160 flex-1"
        />
        <DateInput
          label="Milestone target date"
          empty="Target date"
          clearLabel="No target date"
          value={date || null}
          onChange={(next) => setDate(next ?? '')}
          className="w-160 max-md:w-full"
        />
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
        <p id={errorId} role="alert" className="text-small text-danger-text">
          {error}
        </p>
      )}
      <div className="flex items-center justify-end gap-8">
        {unavailable && <p className="mr-auto text-small text-text-tertiary">{unavailable}</p>}
        <Button size="small" variant="text" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="small" variant="primary" type="submit" aria-disabled={unavailable ? true : undefined}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
