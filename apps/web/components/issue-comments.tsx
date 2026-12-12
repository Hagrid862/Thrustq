'use client';

import type { SyncRow } from '@thrustq/shared';
import { useEffect, useRef, useState } from 'react';
import { useCommentIds, useRow } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { CommentComposer } from './comment-composer';
import { IssueComment } from './issue-comment';

type Props = { issue: Pick<SyncRow<'issue'>, 'id' | 'project_id'> };

/**
 * The comments of an issue and the box to add one (F13): the thread oldest first, the composer at the bottom. A region
 * with its own heading. Someone else's new comment is announced politely; the person's own is not (it is on the page
 * where they typed it). The activity stream (#125) will share the thread later.
 */
export function IssueComments({ issue }: Props) {
  const ids = useCommentIds(issue.id);
  const project = useRow('project', issue.project_id);
  const myId = useSyncIdentity()?.userId ?? null;
  const archived = project?.archived_at != null;

  return (
    <section aria-labelledby="issue-comments-heading" className="flex flex-col gap-16">
      <h2 id="issue-comments-heading" className="sr-only">
        Comments
      </h2>
      {ids.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-24 p-0">
          {ids.map((id) => (
            <li key={id}>
              <CommentById id={id} myId={myId} open={!archived} />
            </li>
          ))}
        </ul>
      )}
      <CommentComposer issueId={issue.id} archived={archived} />
      <NewCommentAnnouncer ids={ids} myId={myId} />
    </section>
  );
}

function CommentById({ id, myId, open }: { id: string; myId: string | null; open: boolean }) {
  const comment = useRow('comment', id);
  return comment ? <IssueComment comment={comment} myId={myId} open={open} /> : null;
}

const RECENT_MS = 2 * 60_000;

/** A polite live region: "Ben commented" when a comment of someone else appears while the page is open. */
function NewCommentAnnouncer({ ids, myId }: { ids: readonly string[]; myId: string | null }) {
  const seen = useRef(new Set(ids));
  const [message, setMessage] = useState('');
  const fresh = ids.filter((id) => !seen.current.has(id));
  const newest = fresh.at(-1);
  const comment = useRow('comment', newest);
  const author = useRow('user', comment?.author_id);

  useEffect(() => {
    if (fresh.length === 0) return;
    // Wait for the comment row itself: an ID can reach the index a moment before the row is readable.
    if (newest && !comment) return;
    for (const id of fresh) seen.current.add(id);
    // Only a comment of the last minutes is news: a first pull that fills an open page is not announced comment by comment.
    const recent = comment ? Date.now() - new Date(comment.created_at).getTime() < RECENT_MS : false;
    if (comment && recent && comment.author_id !== myId) {
      setMessage(`${author?.name?.trim() || author?.email || 'Someone'} commented`);
    }
  }, [fresh, newest, comment, author, myId]);

  return (
    <div aria-live="polite" className="sr-only">
      {message}
    </div>
  );
}
