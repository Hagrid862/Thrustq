'use client';

import { useId } from 'react';
import { useCommentAnchor } from '../lib/issue/comment-anchor';
import { useQuery } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { CommentComposer } from './comment-composer';
import { CommentThread } from './comment-thread';

/** The comment threads of a document (#710), oldest first, with the box for a new one. */
export function DocumentComments({ documentId, open }: { documentId: string; open: boolean }) {
  const heading = useId();
  const myId = useSyncIdentity()?.userId ?? null;
  const anchor = useCommentAnchor();
  // A thread is named by its first comment, which may be deleted while its replies stay.
  const threads = useQuery(`document-threads:${documentId}`, (query) => [
    ...new Set(
      query.ids('commentsByDocument', documentId).flatMap((id) => {
        const comment = query.row('document_comment', id);
        return comment ? [comment.parent_id ?? comment.id] : [];
      }),
    ),
  ]);
  return (
    <section aria-labelledby={heading} className="flex flex-col gap-8">
      <h2 id={heading} className="px-8 text-header-title text-text-primary">
        Comments
      </h2>
      {threads.map((id) => (
        <CommentThread key={id} id={id} documentId={documentId} myId={myId} open={open} anchor={anchor} />
      ))}
      <CommentComposer documentId={documentId} archived={!open} />
    </section>
  );
}
