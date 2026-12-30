'use client';

import { IconPencil, IconTrash } from '@tabler/icons-react';
import { MARKDOWN_MAX_LENGTH, type SyncRow } from '@thrustq/shared';
import { useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { useRelativeTime } from '../lib/issue/use-now';
import { fullDate } from '../lib/list/format-date';
import { uuid7 } from '../lib/local-db/uuid7';
import { sendOverviewMutation } from '../lib/project/overview';
import { personLabel, useRow, useUpdateCommentIds, useUpdateReactionGroups, useUser } from '../lib/store';
import { useConnectionGuard, useSyncEngine, useSyncIdentity } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { foldAway, useArrivals, useFadeBack } from '../lib/writing-motion';
import { Appear } from './appear';
import { Avatar } from './avatar';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { LazyMarkdown } from './lazy-markdown';
import { MarkdownEditor } from './markdown-editor';
import { ReactionRow } from './reactions';
import { RowMenu } from './row-menu';

type Rights = {
  /** The project is archived: comments and reactions are read, not changed. */
  readOnly: boolean;
  /** A workspace owner or admin deletes anyone's comment. */
  manages: boolean;
};

/**
 * The reactions and comments under a project update (#775). Anyone who sees the project reacts and comments; a comment's
 * author edits it; its author, an owner or an admin deletes it. All of it needs a connection (`project_update_*` are online).
 */
export function ProjectUpdateComments({
  updateId,
  authorName,
  readOnly,
  manages,
}: Rights & { updateId: string; authorName: string }) {
  const comments = useUpdateCommentIds(updateId);
  const { unavailable } = useConnectionGuard();
  const [writing, setWriting] = useState(false);
  const back = useFadeBack(writing);
  const arrival = useArrivals(comments);
  return (
    <div className="flex flex-col gap-2">
      <UpdateReactions updateId={updateId} commentId={null} readOnly={readOnly} />
      {comments.length > 0 && (
        <ul
          aria-label={`Comments on the update by ${authorName}`}
          className="flex flex-col gap-3 border-border-default border-t pt-3"
        >
          {comments.map((id) => (
            <CommentRow key={id} commentId={id} readOnly={readOnly} manages={manages} className={arrival(id)} />
          ))}
        </ul>
      )}
      <Appear>
        {!readOnly && writing && (
          // Its buttons and focus ring show in full while it rests; only the opening is clipped.
          <div className="motion-fold motion-fold-bleed">
            <div>
              <NewComment updateId={updateId} onDone={() => setWriting(false)} />
            </div>
          </div>
        )}
      </Appear>
      {!readOnly && !writing && (
        <Button
          size="small"
          variant="text"
          className={cx('self-start', back)}
          aria-label={`Comment on the update by ${authorName}`}
          aria-disabled={unavailable ? true : undefined}
          onClick={() => !unavailable && setWriting(true)}
        >
          Comment
        </Button>
      )}
    </div>
  );
}

function UpdateReactions({
  updateId,
  commentId,
  readOnly,
}: {
  updateId: string;
  commentId: string | null;
  readOnly: boolean;
}) {
  const engine = useSyncEngine();
  const me = useSyncIdentity()?.userId ?? null;
  const { unavailable } = useConnectionGuard();
  const groups = useUpdateReactionGroups(commentId ?? updateId, me);
  const on = { project_update_id: updateId, ...(commentId !== null && { comment_id: commentId }) };
  const send = async (failure: Promise<string | null>) => {
    const text = await failure;
    if (text) toast(text);
  };
  return (
    <ReactionRow
      groups={groups}
      open={!readOnly && !unavailable}
      offer
      react={{
        add: (emoji) =>
          void send(sendOverviewMutation(engine, 'project_update_reaction.add', { id: uuid7(), ...on, emoji })),
        remove: (emoji) => void send(sendOverviewMutation(engine, 'project_update_reaction.remove', { ...on, emoji })),
      }}
    />
  );
}

function CommentRow({ commentId, ...props }: Rights & { commentId: string; className: string | undefined }) {
  const comment = useRow('project_update_comment', commentId);
  return comment ? <CommentEntry comment={comment} {...props} /> : null;
}

function CommentEntry({
  comment,
  readOnly,
  manages,
  className,
}: Rights & { comment: SyncRow<'project_update_comment'>; className: string | undefined }) {
  const engine = useSyncEngine();
  const me = useSyncIdentity()?.userId;
  const { unavailable } = useConnectionGuard();
  const author = useUser(comment.author_id);
  const ago = useRelativeTime(comment.created_at);
  const [editing, setEditing] = useState(false);
  const name = author ? personLabel(author) : 'Someone';
  const mine = comment.author_id === me;
  const back = useFadeBack(editing);
  const row = useRef<HTMLLIElement>(null);
  const menu = useRef<HTMLButtonElement>(null);
  const [deleting, setDeleting] = useState(false);

  const remove = async () => {
    const restore = await foldAway(row.current);
    const failure = await sendOverviewMutation(engine, 'project_update_comment.delete', { comment_id: comment.id });
    if (!failure) return;
    restore();
    toast(failure);
    throw new Error(failure);
  };

  return (
    <li ref={row} className={cx('flex flex-col gap-1', className)}>
      <div className="flex flex-wrap items-center gap-2">
        <Avatar aria-hidden name={name} userId={comment.author_id} size={16} />
        <span className="text-body-medium text-text-primary">{name}</span>
        <time
          dateTime={comment.created_at}
          title={fullDate(comment.created_at)}
          className="text-small text-text-tertiary"
        >
          {ago}
        </time>
        {comment.edited_at && <span className="text-small text-text-tertiary">(edited)</span>}
        {!editing && !readOnly && (mine || manages) && (
          <span className="-my-1 ml-auto flex">
            <RowMenu
              ref={menu}
              label={`Actions for the comment by ${name}`}
              items={[
                ...(mine
                  ? [{ id: 'edit', label: 'Edit comment', icon: IconPencil, onSelect: () => setEditing(true) }]
                  : []),
                {
                  id: 'delete',
                  label: 'Delete comment',
                  icon: IconTrash,
                  tone: 'danger' as const,
                  onSelect: () => setDeleting(true),
                },
              ]}
            />
          </span>
        )}
        <ConfirmDialog
          open={deleting}
          onOpenChange={setDeleting}
          returnFocus={menu}
          title="Delete this comment?"
          confirmLabel="Delete comment"
          tone="danger"
          unavailable={unavailable ?? undefined}
          onConfirm={remove}
        >
          It can’t be brought back.
        </ConfirmDialog>
      </div>
      {editing ? (
        <CommentForm
          initial={comment.body}
          submitLabel="Save comment"
          onCancel={() => setEditing(false)}
          onSubmit={async (body) => {
            const failure =
              body === comment.body
                ? null
                : await sendOverviewMutation(engine, 'project_update_comment.edit', { comment_id: comment.id, body });
            if (!failure) setEditing(false);
            return failure;
          }}
        />
      ) : (
        <LazyMarkdown className={back}>{comment.body}</LazyMarkdown>
      )}
      <UpdateReactions updateId={comment.project_update_id} commentId={comment.id} readOnly={readOnly} />
    </li>
  );
}

function NewComment({ updateId, onDone }: { updateId: string; onDone: () => void }) {
  const engine = useSyncEngine();
  return (
    <CommentForm
      initial=""
      submitLabel="Post comment"
      onCancel={onDone}
      onSubmit={async (body) => {
        const failure = await sendOverviewMutation(engine, 'project_update_comment.create', {
          id: uuid7(),
          project_update_id: updateId,
          body,
        });
        if (!failure) onDone();
        return failure;
      }}
    />
  );
}

function CommentForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: string;
  submitLabel: string;
  /** Answers what went wrong, or `null`. */
  onSubmit: (body: string) => Promise<string | null>;
  onCancel: () => void;
}) {
  const { unavailable } = useConnectionGuard();
  const [body, setBody] = useState(initial);
  const sending = useRef(false);
  const empty = body.trim() === '';

  const submit = async () => {
    if (sending.current || unavailable || empty) return;
    if (body.length > MARKDOWN_MAX_LENGTH) {
      toast('This comment is too long.');
      return;
    }
    sending.current = true;
    try {
      const failure = await onSubmit(body);
      if (failure) toast(failure);
    } finally {
      sending.current = false;
    }
  };

  return (
    <MarkdownEditor
      aria-label="Comment"
      // The form opens from a button that leaves with it: the field takes the focus, as a reply to a comment does.
      autoFocus
      placeholder="Leave a comment"
      value={body}
      onChange={setBody}
      onSubmit={() => void submit()}
      footer={
        <>
          {unavailable && <p className="min-w-0 flex-1 pl-2 text-small text-text-tertiary">{unavailable}</p>}
          <Button size="small" variant="text" onClick={onCancel}>
            Cancel
          </Button>
          <Button size="small" aria-disabled={unavailable || empty ? true : undefined} onClick={() => void submit()}>
            {submitLabel}
          </Button>
        </>
      }
    />
  );
}
