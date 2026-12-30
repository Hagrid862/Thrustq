'use client';

/**
 * Status updates, newest first: how something is going, in words and as On track, At risk or Off track. A project has
 * them (#696) and an initiative does (#709). The parent sends the changes: it says which mutation each one is.
 */

import { IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import { MARKDOWN_MAX_LENGTH, type ProjectHealth, projectHealthSchema } from '@thrustq/shared';
import { type ReactNode, useMemo, useRef, useState } from 'react';
import { useRelativeTime } from '../lib/issue/use-now';
import { fullDate } from '../lib/list/format-date';
import { healthNames } from '../lib/project/health';
import { personLabel, useUser } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { useFadeBack } from '../lib/writing-motion';
import { Appear, Fold } from './appear';
import { Avatar } from './avatar';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { FoldList } from './fold-list';
import { HealthBadge } from './health-badge';
import { LazyMarkdown } from './lazy-markdown';
import { MarkdownEditor } from './markdown-editor';
import { RowMenu } from './row-menu';
import { SectionHeading } from './section-heading';
import { SegmentedControl } from './segmented-control';

const healthOptions = projectHealthSchema.options.map((value) => ({ value, label: healthNames[value] }));

type UpdateRow = {
  id: string;
  author_id: string;
  health: ProjectHealth;
  body: string;
  edited_at: string | null;
  created_at: string;
};

type Actions = {
  /** Each answers what went wrong, or `null`. */
  onPost: (health: ProjectHealth, body: string) => Promise<string | null>;
  onEdit: (id: string, health: ProjectHealth, body: string) => Promise<string | null>;
  onDelete: (id: string) => Promise<string | null>;
};

type Props = Actions & {
  headingId: string;
  /** The accessible name of the list. */
  listLabel: string;
  /** The accessible name of the text field, and its placeholder. */
  label: string;
  placeholder: string;
  updates: readonly UpdateRow[];
  /** Why nothing can be sent now; `undefined` while it can. */
  unavailable: string | undefined;
  /** The updates are read, not changed. */
  readOnly: boolean;
  /** A workspace owner or admin deletes anyone's update. */
  manages: boolean;
  /** What an update carries under its text, such as the comments of a project update. */
  renderBelow?: (updateId: string, authorName: string) => ReactNode;
};

/**
 * The latest update in full, right under how much is done; the ones before it open below. "New update" opens the form,
 * so an empty field is never what the section starts with.
 */
export function Updates({
  headingId,
  listLabel,
  updates,
  readOnly,
  manages,
  onPost,
  onEdit,
  onDelete,
  renderBelow,
  ...field
}: Props) {
  const [writing, setWriting] = useState(false);
  const [all, setAll] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const shown = useMemo(() => (all ? updates : updates.slice(0, 1)), [all, updates]);
  const earlier = updates.length - 1;
  const close = () => {
    setWriting(false);
    button.current?.focus();
  };
  return (
    <section aria-labelledby={headingId} className="flex flex-col">
      <SectionHeading id={headingId} title={updates.length > 0 && !all ? 'Latest update' : 'Updates'}>
        {!readOnly && (
          <Button
            ref={button}
            size="small"
            icon={IconPlus}
            aria-expanded={writing}
            aria-disabled={field.unavailable ? true : undefined}
            onClick={() => (writing ? close() : setWriting(true))}
          >
            New update
          </Button>
        )}
      </SectionHeading>
      <Fold className="pt-2 pb-1">
        {writing && !readOnly && (
          <UpdateForm
            {...field}
            initial={{ health: updates[0]?.health ?? 'on_track', body: '' }}
            submitLabel="Post update"
            onCancel={close}
            onSubmit={async (health, body) => {
              const failure = await onPost(health, body);
              if (!failure) close();
              return failure;
            }}
          />
        )}
      </Fold>
      <Appear>
        {updates.length === 0 && (
          <div className="motion-fold">
            <p className="text-body text-text-tertiary">No updates yet.</p>
          </div>
        )}
      </Appear>
      <FoldList aria-label={listLabel} className="[--fold-bleed:2.5rem]" items={shown} keyOf={(update) => update.id}>
        {(update) => (
          <div className="pt-2 pb-1">
            <UpdateEntry
              update={update}
              {...field}
              readOnly={readOnly}
              manages={manages}
              onEdit={onEdit}
              onDelete={onDelete}
              renderBelow={renderBelow}
            />
          </div>
        )}
      </FoldList>
      <Appear>
        {earlier > 0 && (
          <div className="motion-fold">
            <div className="flex pt-1">
              <Button size="small" variant="text" aria-expanded={all} onClick={() => setAll(!all)}>
                {all ? 'Show only the latest' : `Show ${earlier} earlier ${earlier === 1 ? 'update' : 'updates'}`}
              </Button>
            </div>
          </div>
        )}
      </Appear>
    </section>
  );
}

const focusOnMount = (field: HTMLTextAreaElement | null) => field?.focus();

function UpdateForm({
  initial,
  submitLabel,
  label,
  placeholder,
  unavailable,
  onSubmit,
  onCancel,
}: {
  label: string;
  placeholder: string;
  unavailable: string | undefined;
  initial: { health: ProjectHealth; body: string };
  submitLabel: string;
  /** Answers what went wrong, or `null`. */
  onSubmit: (health: ProjectHealth, body: string) => Promise<string | null>;
  onCancel?: () => void;
}) {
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
    <div className="flex flex-col gap-2">
      <SegmentedControl label="Health" options={healthOptions} value={health} onValueChange={setHealth} />
      <MarkdownEditor
        // The form opens on a button that asked for it: typing goes on in the field.
        ref={focusOnMount}
        aria-label={label}
        placeholder={placeholder}
        value={body}
        onChange={setBody}
        onSubmit={() => void submit()}
        footer={
          <>
            {unavailable && <p className="min-w-0 flex-1 pl-2 text-small text-text-tertiary">{unavailable}</p>}
            {onCancel && (
              <Button size="small" variant="text" onClick={onCancel}>
                Cancel
              </Button>
            )}
            <Button size="small" aria-disabled={unavailable || empty ? true : undefined} onClick={() => void submit()}>
              {submitLabel}
            </Button>
          </>
        }
      />
    </div>
  );
}

function UpdateEntry({
  update,
  label,
  placeholder,
  unavailable,
  readOnly,
  manages,
  onEdit,
  onDelete,
  renderBelow,
}: {
  update: UpdateRow;
  label: string;
  placeholder: string;
  unavailable: string | undefined;
  readOnly: boolean;
  manages: boolean;
  onEdit: Actions['onEdit'];
  onDelete: Actions['onDelete'];
  renderBelow: Props['renderBelow'];
}) {
  const me = useSyncIdentity()?.userId;
  const author = useUser(update.author_id);
  const ago = useRelativeTime(update.created_at);
  const [editing, setEditing] = useState(false);
  const name = author ? personLabel(author) : 'Someone';
  const mine = update.author_id === me;
  const back = useFadeBack(editing);
  const menu = useRef<HTMLButtonElement>(null);
  const [deleting, setDeleting] = useState(false);
  const editable = !readOnly && mine;
  const deletable = !readOnly && (mine || manages);

  const remove = async () => {
    const failure = await onDelete(update.id);
    if (!failure) return;
    toast(failure);
    throw new Error(failure);
  };

  return (
    <div className="flex flex-col gap-2 rounded-xl bg-surface-raised p-4 shadow-soft-4 forced-colors:border">
      <div className="flex flex-wrap items-center gap-2">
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
        {!editing && (editable || deletable) && (
          <span className="-my-1 ml-auto flex">
            <RowMenu
              ref={menu}
              label={`Actions for the update by ${name}`}
              items={[
                ...(editable
                  ? [{ id: 'edit', label: 'Edit update', icon: IconPencil, onSelect: () => setEditing(true) }]
                  : []),
                ...(deletable
                  ? [
                      {
                        id: 'delete',
                        label: 'Delete update',
                        icon: IconTrash,
                        tone: 'danger' as const,
                        onSelect: () => setDeleting(true),
                      },
                    ]
                  : []),
              ]}
            />
          </span>
        )}
        <ConfirmDialog
          open={deleting}
          onOpenChange={setDeleting}
          returnFocus={menu}
          title="Delete this update?"
          confirmLabel="Delete update"
          tone="danger"
          unavailable={unavailable ?? undefined}
          onConfirm={remove}
        >
          It can’t be brought back.
        </ConfirmDialog>
      </div>
      {editing ? (
        <UpdateForm
          initial={{ health: update.health, body: update.body }}
          submitLabel="Save update"
          label={label}
          placeholder={placeholder}
          unavailable={unavailable}
          onCancel={() => setEditing(false)}
          onSubmit={async (health, body) => {
            const failure = await onEdit(update.id, health, body);
            if (!failure) setEditing(false);
            return failure;
          }}
        />
      ) : (
        <LazyMarkdown className={back}>{update.body}</LazyMarkdown>
      )}
      {renderBelow?.(update.id, name)}
    </div>
  );
}
