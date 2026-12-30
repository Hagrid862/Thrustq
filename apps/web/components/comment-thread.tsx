'use client';

import { Collapsible, CollapsiblePanel } from '@lurtia/lurt';
import { IconCircleCheck } from '@tabler/icons-react';
import { memo, useEffect, useRef, useState } from 'react';
import { type CommentSubject, resolveComment } from '../lib/comment/subject';
import { useSubjectComment, useSubjectReplyIds } from '../lib/comment/use-subject';
import { commentElementId } from '../lib/issue/comment-anchor';
import { pendingPosts, readCommentDraft } from '../lib/issue/comment-drafts';
import { useIssueMutate } from '../lib/issue/use-issue-mutation';
import { keptFormNames } from '../lib/kept-forms';
import { useCommentAuthor } from '../lib/store';
import { useCanEdit, useSyncIdentity } from '../lib/sync/provider';
import { useArrivals } from '../lib/writing-motion';
import { Appear } from './appear';
import { Button } from './button';
import { CommentComposer } from './comment-composer';
import { Icon } from './icon';
import { IssueComment } from './issue-comment';

type Props = {
  /** The first comment of the thread. It may be deleted: the thread then stands for its replies. */
  id: string;
  /** What the thread is on: an issue, or a document (#710). */
  issueId?: string;
  documentId?: string;
  myId: string | null;
  /** The project isn't archived. */
  open: boolean;
  /** The comment the page's address points at. */
  anchor: string | null;
};

/**
 * A comment with the replies under it (#695): one level deep, oldest first, and the reply box when asked for. A
 * resolved thread is folded to one line, with Show and Reopen. It opens by itself for the comment the address points
 * at, and for a reply or an edit of the person's that was not sent when the page was left.
 */
export const CommentThread = memo(function CommentThread({ id, issueId, documentId, myId, open, anchor }: Props) {
  const kind: CommentSubject['kind'] = documentId ? 'document' : 'issue';
  const subjectId = (documentId ?? issueId) as string;
  const root = useSubjectComment(kind, id);
  const replyIds = useSubjectReplyIds(kind, id);
  const identity = useSyncIdentity();
  const writable = useCanEdit() && open;
  const mutate = useIssueMutate();
  const author = useCommentAuthor(root?.author_id ?? '');
  const resolver = useCommentAuthor(root?.resolved_by ?? '');
  const resolved = root != null && root.resolved_at !== null;
  const targeted = anchor !== null && (anchor === id || replyIds.includes(anchor));
  const [expanded, setExpanded] = useState(targeted);
  const [replying, setReplying] = useState(false);
  const [request, setRequest] = useState<{ at: number; quote?: string } | null>(null);
  const asked = useRef(0);
  const thread = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (targeted) setExpanded(true);
  }, [targeted]);

  // Someone else resolved the thread while the person types in it: it stays open, or the field would go from under
  // them. Decided while rendering: the panel moves focus out as soon as it closes, before an effect here could look.
  const [wasResolved, setWasResolved] = useState(resolved);
  if (wasResolved !== resolved) {
    setWasResolved(resolved);
    const focused = resolved ? document.activeElement : null;
    if (focused?.matches('textarea') && thread.current?.contains(focused)) setExpanded(true);
  }

  // Read once, when the person is known.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a reply that arrives later has nothing kept.
  useEffect(() => {
    if (!identity) return;
    const box = { userId: identity.userId, workspaceId: identity.workspaceId, issueId: subjectId, threadId: id };
    const unsent = readCommentDraft(box) !== '' || pendingPosts(box).length > 0;
    const kept = new Set(keptFormNames(identity, 'comment:'));
    if (unsent) setReplying(true);
    if (unsent || [id, ...replyIds].some((commentId) => kept.has(`comment:${commentId}`))) setExpanded(true);
  }, [identity, subjectId, id]);

  const arrival = useArrivals(replyIds);
  const folded = resolved && !expanded;
  // Drawn once it has been open, and then only hidden: what is being typed in it stays.
  const drawn = useRef(false);
  drawn.current ||= !folded;

  if (!root && replyIds.length === 0) return null;

  const reply = (quote?: string) => {
    asked.current += 1;
    setReplying(true);
    setExpanded(true);
    setRequest({ at: asked.current, quote });
  };
  const resolve = (value: boolean) => {
    if (value) setExpanded(false);
    void resolveComment(mutate, kind, id, value);
  };
  const count = replyIds.length;
  // A reply to a deleted comment is refused: no new box, only one that still holds text.
  const onReply = root ? reply : undefined;

  return (
    <div ref={thread} data-thread className="flex flex-col gap-1">
      <Appear>
        {resolved && (
          <div className="motion-fold">
            <div className="flex items-center gap-2 rounded-lg bg-row px-3 py-1.5 text-small text-text-secondary">
              <Icon as={IconCircleCheck} className="shrink-0" />
              <p className="m-0 min-w-0 flex-1 truncate">
                {`Thread by ${author?.name ?? 'Unknown member'}, resolved by ${resolver?.name ?? 'Unknown member'}`}
                {count > 0 && ` · ${count} ${count === 1 ? 'reply' : 'replies'}`}
              </p>
              <Button
                data-thread-toggle
                variant="text"
                size="small"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? 'Hide' : 'Show'}
              </Button>
              {writable && (
                <Button
                  variant="text"
                  size="small"
                  onClick={() => {
                    resolve(false);
                    setExpanded(true);
                    // This button goes with the line it is on.
                    requestAnimationFrame(() =>
                      thread.current?.querySelector<HTMLElement>('[aria-label="Comment actions"]')?.focus(),
                    );
                  }}
                >
                  Reopen
                </Button>
              )}
            </div>
          </div>
        )}
      </Appear>
      {/* There from the start, so that a thread shown for the first time opens by its height too. */}
      <Collapsible open={!folded} onOpenChange={setExpanded}>
        {/* Once drawn it stays in the page, also folded: the browser's page search finds and opens it, and its rows keep
            their size. With none, the reactions would grow after the panel, which would end with a jump. */}
        <CollapsiblePanel hiddenUntilFound className="flex flex-col gap-1 wrap-normal">
          {drawn.current && (
            <>
              {root ? (
                <IssueComment
                  comment={root}
                  myId={myId}
                  open={open}
                  onReply={onReply}
                  onResolve={resolve}
                  replies={count}
                  highlighted={anchor === id}
                />
              ) : (
                <p id={commentElementId(id)} className="m-0 px-2 py-1.5 text-small text-text-tertiary">
                  This comment was deleted.
                </p>
              )}
              {count > 0 && (
                <ul
                  aria-label="Replies"
                  className="m-0 ml-4 flex list-none flex-col gap-1 border-l border-border-default p-0 pl-3"
                >
                  {replyIds.map((replyId) => (
                    <li key={replyId} className={arrival(replyId)}>
                      <Reply
                        id={replyId}
                        kind={kind}
                        myId={myId}
                        open={open}
                        onReply={onReply}
                        highlighted={anchor === replyId}
                      />
                    </li>
                  ))}
                </ul>
              )}
              <Appear>
                {replying && (
                  // Not clipped: the lists of the editor stand outside the box.
                  <div className="motion-reflow [--reflow-slide:0px]">
                    <div className="ml-4 pl-3">
                      <CommentComposer
                        issueId={issueId}
                        documentId={documentId}
                        parentId={id}
                        archived={!open}
                        request={request}
                        onCancel={() => {
                          setReplying(false);
                          setRequest(null);
                        }}
                      />
                    </div>
                  </div>
                )}
              </Appear>
            </>
          )}
        </CollapsiblePanel>
      </Collapsible>
    </div>
  );
});

function Reply({
  id,
  kind,
  ...props
}: {
  id: string;
  kind: CommentSubject['kind'];
  myId: string | null;
  open: boolean;
  onReply?: (quote?: string) => void;
  highlighted: boolean;
}) {
  const comment = useSubjectComment(kind, id);
  return comment ? <IssueComment comment={comment} {...props} /> : null;
}
