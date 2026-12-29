'use client';

/**
 * Status updates, newest first: how something is going, in words and as On track, At risk or Off track. A project has
 * them (#696) and an initiative does (#709). The parent sends the changes: it says which mutation each one is.
 */

import { MARKDOWN_MAX_LENGTH, type ProjectHealth, projectHealthSchema } from '@thrustq/shared';
import { type ReactNode, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { useRelativeTime } from '../lib/issue/use-now';
import { fullDate } from '../lib/list/format-date';
import { healthNames } from '../lib/project/health';
import { personLabel, useUser } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { foldAway, useArrivals, useFadeBack } from '../lib/writing-motion';
import { Appear } from './appear';
import { Avatar } from './avatar';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { HealthBadge } from './health-badge';
import { LazyMarkdown } from './lazy-markdown';
import { MarkdownEditor } from './markdown-editor';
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
  const arrival = useArrivals(updates.map((update) => update.id));
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h2 id={headingId} className="text-section text-text-primary">
        Updates
      </h2>
      {!readOnly && <NewUpdate {...field} onPost={onPost} />}
      <Appear>
        {updates.length === 0 && (
          <div className="motion-fold">
            <p className="text-body text-text-tertiary">No updates yet.</p>
          </div>
        )}
      </Appear>
      {updates.length > 0 && (
        <ul aria-label={listLabel} className="flex flex-col gap-3">
          {updates.map((update) => (
            <UpdateEntry
              key={update.id}
              className={arrival(update.id)}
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

function NewUpdate({
  onPost,
  ...field
}: {
  label: string;
  placeholder: string;
  unavailable: string | undefined;
  onPost: Actions['onPost'];
}) {
  // A new key empties the form after each update posted.
  const [posted, setPosted] = useState(0);
  return (
    <UpdateForm
      key={posted}
      {...field}
      initial={{ health: 'on_track', body: '' }}
      submitLabel="Post update"
      onSubmit={async (health, body) => {
        const failure = await onPost(health, body);
        if (!failure) setPosted((count) => count + 1);
        return failure;
      }}
    />
  );
}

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
  className,
}: {
  className: string | undefined;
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
  const card = useRef<HTMLLIElement>(null);

  const remove = async () => {
    const restore = await foldAway(card.current);
    const failure = await onDelete(update.id);
    if (!failure) return;
    restore();
    toast(failure);
    throw new Error(failure);
  };

  return (
    <li
      ref={card}
      className={cx(
        'flex flex-col gap-2 rounded-xl bg-surface-raised p-4 shadow-soft-4 forced-colors:border',
        className,
      )}
    >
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
        {/* Together, at the end of the line or of their own on a narrow screen. */}
        <span className="ml-auto flex items-center gap-1">
          {!readOnly && mine && !editing && (
            <Button
              size="small"
              variant="text"
              aria-label={`Edit the update by ${name}`}
              onClick={() => setEditing(true)}
            >
              Edit
            </Button>
          )}
          {!readOnly && (mine || manages) && (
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
        </span>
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
    </li>
  );
}
