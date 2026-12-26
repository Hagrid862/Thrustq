'use client';

import {
  IconArrowBackUp,
  IconCircleCheck,
  IconDots,
  IconLink,
  IconPaperclip,
  IconPencil,
  IconQuote,
  IconRotateClockwise,
  IconTrash,
} from '@tabler/icons-react';
import { bodySchema, MARKDOWN_MAX_LENGTH } from '@thrustq/shared';
import { type ComponentProps, useEffect, useRef, useState } from 'react';
import { type CommentSubject, deleteComment, editComment, subjectOf, type ThreadComment } from '../lib/comment/subject';
import { useCommentEditing } from '../lib/comment/use-subject';
import { cx } from '../lib/cx';
import { useFindIssues } from '../lib/editor/issue-options';
import { commentElementId, commentHash, quoteOf } from '../lib/issue/comment-anchor';
import { takePendingPost } from '../lib/issue/comment-drafts';
import { copyWithToast } from '../lib/issue/copy';
import { useIssueMutate } from '../lib/issue/use-issue-mutation';
import { useRelativeTime } from '../lib/issue/use-now';
import { forgetKeptForm, readKeptForm } from '../lib/kept-forms';
import { fullDate } from '../lib/list/format-date';
import { useCommentAuthor } from '../lib/store';
import { useCanEdit, useSyncIdentity } from '../lib/sync/provider';
import { toast } from '../lib/toast';
import { useKeptForm } from '../lib/use-kept-form';
import { Avatar } from './avatar';
import { Button } from './button';
import { ConfirmDialog } from './confirm-dialog';
import { IconButton } from './icon-button';
import { useParseAhead } from './markdown';
import { MarkdownEditor, type MarkdownEditorFiles } from './markdown-editor';
import { MentionMarkdown } from './mention-markdown';
import { DropdownMenu, type MenuItem, type MenuSection } from './menu';
import { OnFirstPress } from './on-first-press';
import { DocumentReactionPicker, DocumentReactions, ReactionPicker, Reactions } from './reactions';

type Props = {
  /** A comment on an issue or on a document (#710). */
  comment: ThreadComment;
  /** The person looking: Edit and Delete are for their own comments only (the server checks it too). */
  myId: string | null;
  /** The comment may be changed: the project isn't archived. */
  open: boolean;
  /** Opens the reply box of the thread, with `quote` in it. Absent when the thread takes no replies. */
  onReply?: (quote?: string) => void;
  /** Resolves the thread. Given to its first comment only. */
  onResolve?: (resolved: boolean) => void;
  /** How many replies stay behind when this first comment of a thread is deleted. */
  replies?: number;
  /** The page's address points at this comment: it is scrolled to and marked. */
  highlighted?: boolean;
};

/** The element of the thread an article is in: what a menu action gives focus to is looked up there. */
const threadOf = (article: HTMLElement | null) => article?.closest<HTMLElement>('[data-thread]');

/** The editor of a comment being edited. Looks up who the `@` picker lists only now, not for every comment on the page. */
function CommentEditor({
  subject,
  ...props
}: { subject: CommentSubject } & Pick<
  ComponentProps<typeof MarkdownEditor>,
  'ref' | 'value' | 'onChange' | 'onSubmit' | 'filesRef' | 'onUploadingChange' | 'footer'
>) {
  const { attach, mentionPeople } = useCommentEditing(subject);
  const findIssues = useFindIssues();
  return (
    <MarkdownEditor
      aria-label="Edit comment"
      mentionPeople={mentionPeople}
      findIssues={findIssues}
      preview={MentionMarkdown}
      headingLevel={3}
      attach={attach}
      {...props}
    />
  );
}

/**
 * One comment (components.md `issue/comment`, F13): avatar, name, relative time, "edited" and the Markdown body.
 * Its actions show on hover and on keyboard focus within the comment (never hover-only). "Comment actions" holds
 * Edit and Delete for the author's own. Editing swaps the body for the composer with Save comment and Cancel; `⌘Enter`
 * saves. Delete asks first. Both work offline: they queue as `comment.edit` and `comment.delete`.
 *
 * A comment by someone who has left the workspace stays, with "(former member)" after the name (D9).
 *
 * With threads (#695) it also has "Add reaction", "Reply in thread" and, in the menu, Quote reply, Copy link and, on
 * the first comment of a thread, Resolve thread.
 */
export function IssueComment({ comment, myId, open, onReply, onResolve, replies = 0, highlighted = false }: Props) {
  const author = useCommentAuthor(comment.author_id);
  const canEdit = useCanEdit();
  const mutate = useIssueMutate();
  const postedAgo = useRelativeTime(comment.created_at);
  const identity = useSyncIdentity();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  useParseAhead(editing ? draft : null);
  const [deleting, setDeleting] = useState(false);
  /** The "Comment actions" button: focus goes back to it after an edit or a delete that was called off. */
  const actionsButton = useRef<HTMLButtonElement | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const files = useRef<MarkdownEditorFiles>(null);
  /** A comment saved now would leave the file that is on its way behind. */
  const uploading = useRef(false);
  const own = myId !== null && comment.author_id === myId;
  const writable = open && canEdit;
  const actions = own && writable;
  const article = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  /** What was selected in the body when the actions were pressed: opening the menu may lose the selection. */
  const selected = useRef('');
  const focusNext = useRef<(() => HTMLElement | null | undefined) | null>(null);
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

  const findActionsButton = () =>
    article.current?.querySelector<HTMLButtonElement>('header button[aria-label="Comment actions"]') ?? null;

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
    // Back to where the person was: the menu that holds "Edit comment".
    queueMicrotask(() => findActionsButton()?.focus());
  };

  useEffect(() => {
    if (!highlighted) return;
    const frame = requestAnimationFrame(() => article.current?.scrollIntoView?.({ block: 'center' }));
    return () => cancelAnimationFrame(frame);
  }, [highlighted]);

  const noteSelection = () => {
    const selection = window.getSelection();
    const within = (node: Node | null) => node !== null && body.current?.contains(node) === true;
    selected.current =
      selection && !selection.isCollapsed && within(selection.anchorNode) && within(selection.focusNode)
        ? selection.toString().trim()
        : '';
  };

  const items: MenuItem[] = [
    ...(writable && onReply
      ? [
          {
            id: 'quote',
            label: 'Quote reply',
            icon: IconQuote,
            onSelect: () => {
              focusNext.current = () => threadOf(article.current)?.querySelector('textarea[aria-label="Reply"]');
              onReply(quoteOf(selected.current || comment.body));
              selected.current = '';
            },
          },
        ]
      : []),
    {
      id: 'link',
      label: 'Copy link',
      icon: IconLink,
      onSelect: () => {
        const { origin, pathname } = window.location;
        void copyWithToast(`${origin}${pathname}${commentHash(comment.id)}`, 'Link copied');
      },
    },
    ...(writable && onResolve
      ? [
          {
            id: 'resolve',
            label: comment.resolved_at === null ? 'Resolve thread' : 'Reopen thread',
            icon: comment.resolved_at === null ? IconCircleCheck : IconRotateClockwise,
            onSelect: () => {
              // Resolving folds the thread away, this menu's button with it: focus goes to what is left of it.
              if (comment.resolved_at === null) {
                const thread = threadOf(article.current);
                focusNext.current = () => thread?.querySelector('[data-thread-toggle]');
              }
              onResolve(comment.resolved_at === null);
            },
          },
        ]
      : []),
    ...(actions
      ? [
          {
            id: 'edit',
            label: 'Edit comment',
            icon: IconPencil,
            onSelect: () => {
              focusNext.current = () => field.current;
              startEditing();
            },
          },
        ]
      : []),
  ];
  const menu: MenuSection[] = [
    { id: 'comment', items },
    ...(actions
      ? [
          {
            id: 'delete',
            items: [
              {
                id: 'delete',
                label: 'Delete comment',
                icon: IconTrash,
                tone: 'danger' as const,
                onSelect: () => {
                  actionsButton.current = findActionsButton();
                  setDeleting(true);
                },
              },
            ],
          },
        ]
      : []),
  ];

  const unchanged = draft === comment.body;
  const valid = bodySchema.safeParse(draft).success;
  const save = () => {
    if (uploading.current) {
      toast('Wait for the file to finish attaching.');
      return;
    }
    if (unchanged) return stopEditing();
    if (!valid) {
      // An empty text has a disabled button; a too long one says why it was not saved.
      if (draft.trim() !== '')
        toast(`A comment can’t be longer than ${MARKDOWN_MAX_LENGTH.toLocaleString('en-US')} characters.`);
      return;
    }
    void editComment(mutate, comment, draft);
    stopEditing();
  };

  return (
    // Contained, so that a change elsewhere in the thread costs the browser nothing here. Always, as starting or ending
    // containment costs a layout of the whole list. It makes each comment a layer of its own, so the edited one is raised:
    // the `@` picker of its editor reaches over the comments below, also over one that is edited too.
    <article
      ref={article}
      id={commentElementId(comment.id)}
      aria-label={`${comment.parent_id === null ? 'Comment' : 'Reply'} by ${name}`}
      data-highlighted={highlighted || undefined}
      className={cx(
        'group/comment flex items-start gap-12 rounded-8 p-8 [contain:layout_style]',
        highlighted && 'bg-surface-selected',
        editing && 'relative z-10 focus-within:z-20',
      )}
    >
      {/* As tall as the header, which its action buttons make 24 px (32 on a phone), so the face is on the name's line. */}
      <span className="flex h-24 shrink-0 items-center max-md:h-32">
        {author && <Avatar name={author.name} userId={comment.author_id} size={18} />}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <header className="flex min-h-24 flex-wrap items-center gap-8 max-md:min-h-32">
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
          {!editing && (
            // Also while a menu or the picker of these is open, when focus is in it and not in the comment.
            <div
              onPointerDownCapture={noteSelection}
              className="ml-auto flex shrink-0 items-center gap-4 opacity-0 transition-opacity group-focus-within/comment:opacity-100 group-hover/comment:opacity-100 has-[[aria-expanded=true]]:opacity-100 pointer-coarse:opacity-100"
            >
              {writable &&
                ('document_id' in comment ? (
                  <DocumentReactionPicker commentId={comment.id} />
                ) : (
                  <ReactionPicker issueId={comment.issue_id} commentId={comment.id} />
                ))}
              {writable && onReply && (
                <IconButton
                  plain
                  icon={IconArrowBackUp}
                  label="Reply in thread"
                  size="small"
                  onClick={() => onReply()}
                />
              )}
              <OnFirstPress icon={IconDots} label="Comment actions" popup="menu">
                {(trigger) => (
                  <DropdownMenu
                    label="Comment actions"
                    align="end"
                    items={menu}
                    finalFocus={() => {
                      const next = focusNext.current?.();
                      focusNext.current = null;
                      return next ?? true;
                    }}
                    trigger={trigger}
                  />
                )}
              </OnFirstPress>
            </div>
          )}
        </header>
        {editing ? (
          <div className="pb-4">
            <CommentEditor
              ref={field}
              subject={subjectOf(comment)}
              value={draft}
              onChange={setDraft}
              onSubmit={save}
              filesRef={files}
              onUploadingChange={(next) => {
                uploading.current = next;
              }}
              footer={
                <>
                  <IconButton
                    size="small"
                    icon={IconPaperclip}
                    label="Attach a file"
                    onClick={() => files.current?.choose()}
                  />
                  <Button variant="text" size="small" onClick={stopEditing}>
                    Cancel
                  </Button>
                  <Button size="small" aria-disabled={!unchanged && draft.trim() === ''} onClick={save}>
                    Save comment
                  </Button>
                </>
              }
            />
          </div>
        ) : (
          <div ref={body}>
            <MentionMarkdown
              headingLevel={3}
              className="text-reading text-text-primary"
              // Ticking a box of one's own comment is an edit of it.
              onToggleTask={actions ? (body) => void editComment(mutate, comment, body) : undefined}
            >
              {comment.body}
            </MentionMarkdown>
          </div>
        )}
        {'document_id' in comment ? (
          <DocumentReactions comment={comment} open={open} />
        ) : (
          <Reactions issueId={comment.issue_id} commentId={comment.id} open={open} />
        )}
      </div>
      {own && (
        <ConfirmDialog
          tone="danger"
          open={deleting}
          onOpenChange={setDeleting}
          title="Delete this comment?"
          confirmLabel="Delete comment"
          returnFocus={actionsButton}
          onConfirm={async () => {
            // A deleted comment that was still waiting for the server must not come back as a refused post.
            if (identity) {
              const threadId = comment.parent_id ?? undefined;
              takePendingPost({ ...identity, issueId: subjectOf(comment).id, threadId }, comment.id);
            }
            forgetKept();
            await deleteComment(mutate, comment);
          }}
        >
          {replies > 0
            ? 'It will be removed for everyone, and the replies stay. This can’t be undone.'
            : 'It will be removed for everyone. This can’t be undone.'}
        </ConfirmDialog>
      )}
    </article>
  );
}
