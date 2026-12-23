'use client';

import { bodySchema, MARKDOWN_MAX_LENGTH, type SyncRow } from '@thrustq/shared';
import { type ComponentProps, useEffect, useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { useFindIssues } from '../lib/editor/issue-options';
import { takePendingPost } from '../lib/issue/comment-drafts';
import { useIssueMutate } from '../lib/issue/use-issue-mutation';
import { useRelativeTime } from '../lib/issue/use-now';
import { forgetKeptForm, readKeptForm } from '../lib/kept-forms';
import { fullDate } from '../lib/list/format-date';
import { useCommentAuthor } from '../lib/store';
import { useCanEdit, useSyncIdentity } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { useKeptForm } from '../lib/use-kept-form';
import { useIssueMentionPeople } from '../lib/use-mention-people';
import { Avatar } from './avatar';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { useParseAhead } from './markdown';
import { MarkdownEditor } from './markdown-editor';
import { MentionMarkdown } from './mention-markdown';

type Props = {
  comment: SyncRow<'comment'>;
  /** The person looking: Edit and Delete are for their own comments only (the server checks it too). */
  myId: string | null;
  /** The comment may be changed: the project isn't archived. */
  open: boolean;
};

/** The editor of a comment being edited. Looks up who the `@` picker lists only now, not for every comment on the page. */
function CommentEditor({
  issueId,
  ...props
}: { issueId: string } & Pick<ComponentProps<typeof MarkdownEditor>, 'ref' | 'value' | 'onChange' | 'onSubmit'>) {
  const mentionPeople = useIssueMentionPeople(issueId);
  const findIssues = useFindIssues();
  return (
    <MarkdownEditor
      aria-label="Edit comment"
      mentionPeople={mentionPeople}
      findIssues={findIssues}
      preview={MentionMarkdown}
      headingLevel={3}
      {...props}
    />
  );
}

/**
 * One comment (components.md `issue/comment`, F13): avatar, name, relative time, "edited" and the Markdown body.
 * The author's own comments have Edit and Delete, shown on hover and on keyboard focus within the comment (never
 * hover-only). Editing swaps the body for the editor with Save comment and Cancel; `⌘Enter` saves. Delete asks first.
 * Both work offline: they queue as `comment.edit` and `comment.delete`.
 *
 * A comment by someone who has left the workspace stays, with "(former member)" after the name (D9).
 */
export function IssueComment({ comment, myId, open }: Props) {
  const author = useCommentAuthor(comment.author_id);
  const canEdit = useCanEdit();
  const mutate = useIssueMutate();
  const postedAgo = useRelativeTime(comment.created_at);
  const identity = useSyncIdentity();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  useParseAhead(editing ? draft : null);
  const [deleting, setDeleting] = useState(false);
  const editButton = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const own = myId !== null && comment.author_id === myId;
  const actions = own && open && canEdit;
  const name = author?.name ?? 'Unknown member';
  const keptName = `comment:${comment.id}`;
  const forgetKept = useKeptForm(keptName, () => (editing && draft !== comment.body ? { body: draft } : null));

  // An edit that was open when the page loaded again opens with its text, once the comment can be changed.
  useEffect(() => {
    if (!actions || !identity) return;
    const body = readKeptForm(identity, keptName)?.body;
    if (typeof body !== 'string') return;
    forgetKeptForm(identity, keptName);
    setDraft(body);
    setEditing(true);
  }, [actions, identity, keptName]);

  // The comment can be deleted by this person on another device, or the project archived, while it is open for editing.
  useEffect(() => {
    if (editing && !actions) setEditing(false);
  }, [editing, actions]);

  const startEditing = () => {
    setDraft(comment.body);
    setEditing(true);
  };

  useEffect(() => {
    if (!editing) return;
    const element = field.current;
    if (!element) return;
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
  }, [editing]);

  const stopEditing = () => {
    forgetKept();
    setEditing(false);
    // Back to where the person was: the Edit button of this comment.
    queueMicrotask(() => editButton.current?.focus());
  };

  const unchanged = draft === comment.body;
  const valid = bodySchema.safeParse(draft).success;
  const save = () => {
    if (unchanged) return stopEditing();
    if (!valid) {
      // An empty text has a disabled button; a too long one says why it was not saved.
      if (draft.trim() !== '')
        toast(`A comment can’t be longer than ${MARKDOWN_MAX_LENGTH.toLocaleString('en-US')} characters.`);
      return;
    }
    void mutate('comment.edit', { comment_id: comment.id, body: draft });
    stopEditing();
  };

  return (
    // Contained, so that a change elsewhere in the thread costs the browser nothing here. Always, as starting or ending
    // containment costs a layout of the whole list. It makes each comment a layer of its own, so the edited one is raised:
    // the `@` picker of its editor reaches over the comments below, also over one that is edited too.
    <article
      aria-label={`Comment by ${name}`}
      className={cx(
        'group/comment flex items-start gap-12 rounded-6 p-8 [contain:layout_style]',
        editing && 'relative z-10 focus-within:z-20',
      )}
    >
      <span className="flex h-20 shrink-0 items-center">
        {author && <Avatar name={author.name} userId={comment.author_id} size={18} />}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <header className="flex min-h-20 items-center gap-8">
          <span className="min-w-0 truncate text-body-medium text-text-primary">
            {name}
            {author?.former && <span className="text-text-tertiary"> (former member)</span>}
          </span>
          <time
            dateTime={comment.created_at}
            title={fullDate(comment.created_at)}
            className="shrink-0 text-small text-text-tertiary"
          >
            {postedAgo}
          </time>
          {comment.edited_at && (
            <span title={fullDate(comment.edited_at)} className="shrink-0 text-small text-text-tertiary">
              edited
            </span>
          )}
          {actions && !editing && (
            <div className="ml-auto flex shrink-0 items-center gap-4 opacity-0 transition-opacity group-focus-within/comment:opacity-100 group-hover/comment:opacity-100 pointer-coarse:opacity-100">
              <Button ref={editButton} variant="text" size="small" onClick={startEditing}>
                Edit
              </Button>
              <Button variant="danger-text" size="small" onClick={() => setDeleting(true)}>
                Delete
              </Button>
            </div>
          )}
        </header>
        {editing ? (
          <div className="flex flex-col gap-8">
            <CommentEditor ref={field} issueId={comment.issue_id} value={draft} onChange={setDraft} onSubmit={save} />
            <div className="flex items-center gap-8">
              <Button variant="primary" size="small" aria-disabled={!unchanged && draft.trim() === ''} onClick={save}>
                Save comment
              </Button>
              <Button variant="text" size="small" onClick={stopEditing}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <MentionMarkdown
            headingLevel={3}
            className="text-reading text-text-primary"
            // Ticking a box of one's own comment is an edit of it.
            onToggleTask={actions ? (body) => void mutate('comment.edit', { comment_id: comment.id, body }) : undefined}
          >
            {comment.body}
          </MentionMarkdown>
        )}
      </div>
      {own && (
        <ConfirmDialog
          tone="danger"
          open={deleting}
          onOpenChange={setDeleting}
          title="Delete this comment?"
          confirmLabel="Delete comment"
          onConfirm={async () => {
            // A deleted comment that was still waiting for the server must not come back as a refused post.
            if (identity) takePendingPost({ ...identity, issueId: comment.issue_id }, comment.id);
            forgetKept();
            await mutate('comment.delete', { comment_id: comment.id });
          }}
        >
          It will be removed for everyone. This can’t be undone.
        </ConfirmDialog>
      )}
    </article>
  );
}
