'use client';

import { ProgressBar } from '@lurtia/lurt';
import { IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import { MARKDOWN_MAX_LENGTH, nameSchema, type SyncRow } from '@thrustq/shared';
import { type FormEvent, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { uuid7 } from '../lib/local-db/uuid7';
import { dayLabel, progressSentence } from '../lib/project/format';
import { sendOverviewMutation } from '../lib/project/overview';
import { useMilestoneProgress, useMilestonesOf } from '../lib/store';
import { useConnectionGuard, useSyncEngine } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { useFadeBack } from '../lib/writing-motion';
import { Appear, Fold } from './appear';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { DateInput, fromDay, toDay } from './date-input';
import { FoldList } from './fold-list';
import { LazyMarkdown } from './lazy-markdown';
import { MarkdownEditor } from './markdown-editor';
import { RowMenu } from './row-menu';
import { SectionHeading } from './section-heading';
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
  const { unavailable } = useConnectionGuard();
  const [adding, setAdding] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const close = () => {
    setAdding(false);
    button.current?.focus();
  };
  return (
    <section aria-labelledby="project-milestones-heading" className="flex flex-col">
      <SectionHeading id="project-milestones-heading" title="Milestones" count={milestones.length}>
        {!readOnly && (
          <Button
            ref={button}
            size="small"
            variant="text"
            icon={IconPlus}
            aria-expanded={adding}
            aria-disabled={unavailable ? true : undefined}
            onClick={() => (adding ? close() : setAdding(true))}
          >
            New milestone
          </Button>
        )}
      </SectionHeading>
      <Fold className="pt-2 pb-1">{adding && !readOnly && <AddMilestone projectId={projectId} onClose={close} />}</Fold>
      <Appear>
        {milestones.length === 0 && (
          <div className="motion-fold">
            <p className="text-body text-text-tertiary">No milestones.</p>
          </div>
        )}
      </Appear>
      {/* Out to the edge of the column, so the text of a row lines up with the heading and its hover fill has room. */}
      <FoldList aria-label="Milestones" className="-mx-2 pt-1" items={milestones} keyOf={(milestone) => milestone.id}>
        {(milestone) => <MilestoneRow milestone={milestone} readOnly={readOnly} />}
      </FoldList>
    </section>
  );
}

/** A name the server takes, else what to say. */
function nameProblem(name: string): string | null {
  return nameSchema.safeParse(name).success ? null : 'Enter a name of 80 characters or fewer.';
}

/** A day with a whole year, or none, else what to say: `null` also stands for typed text that is no date. */
function dateProblem(date: Date | null, typed: string): string | null {
  if (!date) return typed.trim() ? 'Type the target date like "March 31, 2027".' : null;
  return date.getFullYear() < 1000 ? 'Enter a full year for the target date.' : null;
}

function MilestoneRow({ milestone, readOnly }: { milestone: SyncRow<'milestone'>; readOnly: boolean }) {
  const engine = useSyncEngine();
  const { unavailable } = useConnectionGuard();
  const progress = useMilestoneProgress(milestone.id);
  // The values the edit form opened with; `null` while the row is not being edited.
  const [editing, setEditing] = useState<{ name: string; date: string; description: string } | null>(null);
  const percent = progress.total === 0 ? 0 : Math.round((progress.done / progress.total) * 100);
  const [deleting, setDeleting] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  const back = useFadeBack(editing !== null);

  const remove = async () => {
    const failure = await sendOverviewMutation(engine, 'milestone.delete', { milestone_id: milestone.id });
    if (!failure) return;
    toast(failure);
    throw new Error(failure);
  };

  if (editing) {
    return (
      <div key="edit" className="px-2 py-1.5 transition-opacity duration-(--lurt-duration-quick) starting:opacity-0">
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
      </div>
    );
  }
  return (
    <div
      key="view"
      className={cx(
        'flex min-h-menu-item items-center gap-3 rounded-lg px-2 py-1 motion-state hover:bg-surface-hover',
        back,
      )}
    >
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        {/* The name keeps its room: what doesn’t fit beside it goes to the next line, on a phone all of the rest. */}
        <span className="min-w-0 flex-1 basis-40 truncate text-body text-text-primary max-md:basis-full">
          {milestone.name}
        </span>
        <span className="min-w-24 text-right text-small text-text-tertiary max-md:min-w-0 max-md:text-left">
          {dayLabel(milestone.target_date) ?? 'No date'}
        </span>
        <ProgressBar
          aria-label={`Progress of ${milestone.name}`}
          aria-valuetext={progressSentence(progress)}
          value={percent}
          className="w-22 max-sm:w-15"
        />
        {/* Wide enough for "180 of 180 done (100%)", so the bars and dates of the rows line up. */}
        <span className="min-w-36 text-small text-text-tertiary tabular-nums">{progressSentence(progress)}</span>
        {milestone.description?.trim() && (
          <div className="w-full">
            <LazyMarkdown>{milestone.description}</LazyMarkdown>
          </div>
        )}
      </div>
      {!readOnly && (
        <span className="flex shrink-0 max-md:-mr-2">
          <RowMenu
            ref={menu}
            label={`Actions for ${milestone.name}`}
            items={[
              {
                id: 'write',
                items: [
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
                ],
              },
              {
                id: 'danger',
                items: [
                  {
                    id: 'delete',
                    label: 'Delete milestone',
                    icon: IconTrash,
                    tone: 'danger',
                    onSelect: () => setDeleting(true),
                  },
                ],
              },
            ]}
          />
          <ConfirmDialog
            open={deleting}
            onOpenChange={setDeleting}
            returnFocus={menu}
            title={`Delete ${milestone.name}?`}
            confirmLabel="Delete milestone"
            tone="danger"
            unavailable={unavailable ?? undefined}
            onConfirm={remove}
          >
            Its issues stay in the project, without a milestone.
          </ConfirmDialog>
        </span>
      )}
    </div>
  );
}

/** Stays open for the next one, which a plan usually has. */
function AddMilestone({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const engine = useSyncEngine();
  // A new key empties the form after each milestone added.
  const [added, setAdded] = useState(0);
  return (
    <MilestoneForm
      key={added}
      initial={{ name: '', date: '' }}
      submitLabel="Add milestone"
      onCancel={onClose}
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

/** The form opens on a button that asked for it. */
const focusOnMount = (field: HTMLInputElement | null) => field?.focus();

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
  const [date, setDate] = useState(() => toDay(initial.date));
  const dateInput = useRef<HTMLInputElement>(null);
  const [description, setDescription] = useState(initial.description ?? '');
  const [error, setError] = useState<string | null>(null);
  // The state updates after the render; the ref stops a second submit in the same tick.
  const sending = useRef(false);

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (sending.current || unavailable) return;
    const problem =
      nameProblem(name) ??
      dateProblem(date, dateInput.current?.value ?? '') ??
      (description.length > MARKDOWN_MAX_LENGTH ? 'This description is too long.' : null);
    setError(problem);
    if (problem) return;
    sending.current = true;
    try {
      const failure = await onSubmit(name.trim(), date && fromDay(date), description);
      if (failure) toast(failure);
    } finally {
      sending.current = false;
    }
  };

  return (
    <form
      noValidate
      onSubmit={submit}
      onKeyDown={(event) => {
        // The calendar closes on the same key, and has then handled it.
        if (event.key === 'Escape' && !event.defaultPrevented) onCancel();
      }}
      className="flex flex-col gap-1"
    >
      <div className="flex flex-wrap items-center gap-2">
        <TextInput
          ref={focusOnMount}
          aria-label="Milestone name"
          placeholder="Milestone name"
          autoComplete="off"
          value={name}
          onChange={(event) => setName(event.target.value)}
          className="min-w-40 flex-1"
        />
        <div className="w-48 max-md:flex-1">
          <DateInput
            ref={dateInput}
            aria-label="Milestone target date"
            value={date}
            onValueChange={(next) => {
              setDate(next);
              setError(null);
            }}
          />
        </div>
        <Button type="submit" size="small" aria-disabled={unavailable ? true : undefined}>
          {submitLabel}
        </Button>
        <Button size="small" variant="text" onClick={onCancel}>
          Cancel
        </Button>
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
