'use client';

import { useId } from 'react';
import { useCommentAnchor } from '../lib/issue/comment-anchor';
import { useQuery, useStorePartial } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { useArrivals } from '../lib/writing-motion';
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
  const arrival = useArrivals(useStorePartial() ? null : threads);
  return (
    <section aria-labelledby={heading} className="flex flex-col gap-2">
      <h2 id={heading} className="text-section text-text-primary">
        Comments
      </h2>
      {threads.map((id) => (
        <div key={id} className={arrival(id)}>
          <CommentThread id={id} documentId={documentId} myId={myId} open={open} anchor={anchor} />
        </div>
      ))}
      <CommentComposer documentId={documentId} archived={!open} />
    </section>
  );
}
