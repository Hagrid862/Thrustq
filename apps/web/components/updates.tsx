'use client';

/**
 * Status updates, newest first: how something is going, in words and as On track, At risk or Off track. A project has
 * them (#696) and an initiative does (#709). The parent sends the changes: it says which mutation each one is. "New
 * update" opens the composer; an update's Edit and Delete are in its "…" menu.
 */

import { IconMessage2, IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import { MARKDOWN_MAX_LENGTH, type ProjectHealth, projectHealthSchema } from '@thrustq/shared';
import { type ReactNode, useRef, useState } from 'react';
import { useRelativeTime } from '../lib/issue/use-now';
import { fullDate } from '../lib/list/format-date';
import { healthNames } from '../lib/project/health';
import { personLabel, useUser } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { useFocusOnceDrawn } from '../lib/use-focus-once-drawn';
import { Avatar } from './avatar';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { EmptyBody } from './empty-state';
import { HealthBadge } from './health-badge';
import { LazyMarkdown } from './lazy-markdown';
import { MarkdownEditor } from './markdown-editor';
import { RowMenu } from './row-menu';
import { sectionHeading } from './section-heading';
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
  const [composing, setComposing] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const focusOpener = useFocusOnceDrawn(opener);
  const close = () => {
    setComposing(false);
    focusOpener();
  };
  const newUpdate = !readOnly && !composing && (
    <Button ref={opener} size="small" icon={IconPlus} onClick={() => setComposing(true)}>
      New update
    </Button>
  );
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-8">
      <div className="flex min-h-button items-center justify-between gap-8">
        <h2 id={headingId} className={sectionHeading}>
          Updates
        </h2>
        {updates.length > 0 && newUpdate}
      </div>
      {!readOnly && composing && (
        <UpdateForm
          {...field}
          initial={{ health: 'on_track', body: '' }}
          submitLabel="Post update"
          submitVariant="primary"
          onCancel={close}
          onSubmit={async (health, body) => {
            const failure = await onPost(health, body);
            if (!failure) close();
            return failure;
          }}
        />
      )}
      {updates.length === 0 ? (
        !composing && (
          <EmptyBody compact icon={IconMessage2} sentence="No updates yet" hint="Say how it is going, now and then.">
            {newUpdate}
          </EmptyBody>
        )
      ) : (
        <ul aria-label={listLabel} className="flex flex-col gap-12">
          {updates.map((update) => (
            <UpdateEntry
              key={update.id}
              update={update}
              {...field}
              readOnly={readOnly}
              manages={manages}
              onEdit={onEdit}
              onDelete={onDelete}
              renderBelow={renderBelow}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function UpdateForm({
  initial,
  submitLabel,
  submitVariant = 'secondary',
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
  /** Posting is the composer's main action; saving an edit is not. */
  submitVariant?: 'primary' | 'secondary';
  /** Answers what went wrong, or `null`. */
  onSubmit: (health: ProjectHealth, body: string) => Promise<string | null>;
  onCancel: () => void;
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
    <MarkdownEditor
      aria-label={label}
      // It opens from a button or a menu item that leaves with it: the field takes the focus.
      autoFocus
      placeholder={placeholder}
      value={body}
      onChange={setBody}
      onSubmit={() => void submit()}
      footer={
        <>
          <SegmentedControl
            label="Health"
            options={healthOptions}
            value={health}
            onValueChange={setHealth}
            className="mr-auto"
          />
          {unavailable && <p className="text-small text-text-tertiary">{unavailable}</p>}
          {/* The two stay together when a phone wraps them under the health. */}
          <span className="ml-auto flex items-center gap-8">
            <Button size="small" variant="text" onClick={onCancel}>
              Cancel
            </Button>
            <Button
              size="small"
              variant={submitVariant}
              aria-disabled={unavailable || empty ? true : undefined}
              onClick={() => void submit()}
            >
              {submitLabel}
            </Button>
          </span>
        </>
      }
    />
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
  const [deleting, setDeleting] = useState(false);
  const actions = useRef<HTMLButtonElement>(null);
  const name = author ? personLabel(author) : 'Someone';
  const mine = update.author_id === me;

  const remove = async () => {
    const failure = await onDelete(update.id);
    if (!failure) return;
    toast(failure);
    throw new Error(failure);
  };
  const stopEditing = () => {
    setEditing(false);
    queueMicrotask(() => actions.current?.focus());
  };

  return (
    <li className="flex flex-col gap-8 rounded-12 border border-transparent bg-surface-raised p-16 shadow-card">
      <div className="flex min-h-button-small flex-wrap items-center gap-8">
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
        {!readOnly && (mine || manages) && (
          <span className="ml-auto flex">
            <RowMenu
              ref={actions}
              label={`Actions for the update by ${name}`}
              items={[
                ...(mine && !editing
                  ? [{ id: 'edit', label: 'Edit update', icon: IconPencil, onSelect: () => setEditing(true) }]
                  : []),
                {
                  id: 'delete',
                  label: 'Delete update',
                  icon: IconTrash,
                  tone: 'danger',
                  onSelect: () => setDeleting(true),
                },
              ]}
            />
          </span>
        )}
      </div>
      {editing ? (
        <UpdateForm
          initial={{ health: update.health, body: update.body }}
          submitLabel="Save update"
          label={label}
          placeholder={placeholder}
          unavailable={unavailable}
          onCancel={stopEditing}
          onSubmit={async (health, body) => {
            const failure = await onEdit(update.id, health, body);
            if (!failure) stopEditing();
            return failure;
          }}
        />
      ) : (
        <LazyMarkdown>{update.body}</LazyMarkdown>
      )}
      {renderBelow?.(update.id, name)}
      <ConfirmDialog
        title="Delete this update?"
        confirmLabel="Delete update"
        tone="danger"
        unavailable={unavailable ?? undefined}
        open={deleting}
        onOpenChange={setDeleting}
        returnFocus={actions}
        onConfirm={remove}
      >
        It can’t be brought back.
      </ConfirmDialog>
    </li>
  );
}
