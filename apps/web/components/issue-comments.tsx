'use client';

import { IconMessage } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CommandSource } from '../lib/command-menu/commands';
import { type ThreadItem, useThread } from '../lib/issue/activity';
import { useCommentIds, useRow, useStorePartial } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { useRegisterCommands } from './command-menu-provider';
import { CommentComposer } from './comment-composer';
import { IssueActivity } from './issue-activity';
import { IssueComment } from './issue-comment';

type Props = { issue: Pick<SyncRow<'issue'>, 'id' | 'project_id'> };

/**
 * The issue's Activity (F13, components.md `issue/activity`): the comments and the entries of Activity in one stream,
 * oldest first, with the composer at the bottom. A region under the heading "Activity". Someone else's new comment is
 * announced politely; the person's own is not (it is on the page where they typed it). `⌘K` → "Comment" moves focus
 * to the composer (F13 step 1), so a comment needs no mouse.
 */
export function IssueComments({ issue }: Props) {
  const ids = useCommentIds(issue.id);
  const thread = useThread(issue.id);
  // The page can open before the comments and Activity are read from the local copy.
  const partial = useStorePartial();
  const project = useRow('project', issue.project_id);
  const myId = useSyncIdentity()?.userId ?? null;
  const archived = project?.archived_at != null;
  const section = useRef<HTMLElement>(null);

  const source = useMemo<CommandSource>(
    () => ({
      id: 'issue-comment',
      commands: [
        {
          id: 'issue-comment:focus',
          title: 'Comment',
          group: 'issue',
          icon: IconMessage,
          // Not "Add comment": words like "add" are in issue titles, and Enter on them must open the issue.
          titleStartOnly: true,
          disabledReason: archived ? 'This project is archived' : undefined,
          // Focus moves once the menu is gone and has given focus back, or it would take it again.
          run: (menu) => {
            menu.close();
            menu.afterClose(() => {
              const composer = section.current?.querySelector<HTMLElement>('[aria-label="Add a comment"]');
              composer?.focus();
              composer?.scrollIntoView?.({ block: 'center' });
            });
          },
        },
      ],
    }),
    [archived],
  );
  useRegisterCommands(source);

  return (
    <section ref={section} aria-labelledby="issue-comments-heading" className="flex flex-col gap-8">
      <h2 id="issue-comments-heading" className="text-header-title text-text-primary">
        Activity
      </h2>
      {partial && <p className="m-0 text-small text-text-tertiary">Loading…</p>}
      {!partial && thread.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-8 p-0">
          {thread.map((item) => (
            <li key={`${item.type}:${item.id}`}>
              <ThreadEntry item={item} myId={myId} open={!archived} />
            </li>
          ))}
        </ul>
      )}
      <CommentComposer issueId={issue.id} archived={archived} />
      {/* Mounted once the comments are in: what was there all along is not news. */}
      {!partial && <NewCommentAnnouncer ids={ids} myId={myId} />}
    </section>
  );
}

function ThreadEntry({ item, myId, open }: { item: ThreadItem; myId: string | null; open: boolean }) {
  return item.type === 'event' ? (
    <IssueActivity eventId={item.id} />
  ) : (
    <CommentById id={item.id} myId={myId} open={open} />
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
