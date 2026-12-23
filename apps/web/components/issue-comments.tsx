'use client';

import { IconMessage } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { CommandSource } from '../lib/command-menu/commands';
import { cx } from '../lib/cx';
import { type ThreadItem, useThread } from '../lib/issue/activity';
import { chunkThread, type ThreadChunk } from '../lib/issue/thread-chunks';
import { useCommentIds, useRow, useStorePartial } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { useRegisterCommands } from './command-menu-provider';
import { CommentComposer } from './comment-composer';
import { IssueActivity } from './issue-activity';
import { IssueComment } from './issue-comment';

type Props = { issue: Pick<SyncRow<'issue'>, 'id' | 'project_id'> };

/*
 * A thread can hold thousands of rows, all of them in the page, so the browser's search and a screen reader reach each
 * one. What keeps that usable: rows are kept in chunks (`chunkThread`), and only a chunk whose rows differ is drawn
 * again. A row follows neither the clock nor the sync status as a whole. The browser leaves the chunks off screen alone
 * until they come near (`content-visibility`, which keeps them findable and focusable). The chunks of a long thread go
 * into the page a few at a time (`useDrawnCount`).
 */

/** The chunks drawn with the thread itself, more than a screen holds, and how many each step after that adds. */
const FIRST_CHUNKS = 2;
const CHUNKS_PER_STEP = 4;

/** About how tall a row is in px: what stands in for one the browser hasn't laid out or the page doesn't hold yet. */
const EVENT_HEIGHT = 32;
const COMMENT_HEIGHT = 80;
const ROW_GAP = 8;

/** The room rows take before anything has measured them. */
function heightOf(items: readonly ThreadItem[]): number {
  return items.reduce((sum, item) => sum + (item.type === 'event' ? EVENT_HEIGHT : COMMENT_HEIGHT) + ROW_GAP, -ROW_GAP);
}

/**
 * How many chunks of the thread to draw, oldest first: a screenful at once and the rest a step at a time, so that the
 * page answers in between. Once all are in, so is every chunk that comes later.
 */
function useDrawnCount(total: number): number {
  const [limit, setLimit] = useState(FIRST_CHUNKS);
  useEffect(() => {
    // No rows yet, or none any more (the copy is still being read, or was reset): the next ones arrive in steps again.
    if (total === 0) return setLimit(FIRST_CHUNKS);
    if (limit === Number.POSITIVE_INFINITY) return;
    if (limit >= total) return setLimit(Number.POSITIVE_INFINITY);
    const timer = setTimeout(() => setLimit(limit + CHUNKS_PER_STEP));
    return () => clearTimeout(timer);
  }, [limit, total]);
  return Math.min(limit, total);
}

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
  const placed = useRef(new Map<string, number>());
  // Not before the copy is whole: a comment still queued is there earlier, and the rows read after it would all join its chunk.
  const chunks = useMemo(() => (partial ? [] : chunkThread(thread, placed.current)), [thread, partial]);
  const drawn = useDrawnCount(chunks.length);
  const drawing = drawn < chunks.length;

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
        // Not `ul` and `li`: the chunks between the list and its items must be elements of their own.
        // biome-ignore lint/a11y/useSemanticElements: see above
        <div role="list" aria-busy={drawing || undefined} className="flex flex-col gap-8">
          {chunks.slice(0, drawn).map((chunk) => (
            <Chunk key={chunk.id} chunk={chunk} myId={myId} open={!archived} />
          ))}
          {drawing && <div aria-hidden style={{ height: heightOf(chunks.slice(drawn).flatMap((c) => c.items)) }} />}
        </div>
      )}
      <CommentComposer issueId={issue.id} archived={archived} />
      {/* Mounted once the comments are in: what was there all along is not news. */}
      {!partial && <NewCommentAnnouncer ids={ids} myId={myId} />}
    </section>
  );
}

type ChunkProps = { chunk: ThreadChunk; myId: string | null; open: boolean };

const sameRows = (a: ChunkProps, b: ChunkProps) =>
  a.myId === b.myId &&
  a.open === b.open &&
  a.chunk.items.length === b.chunk.items.length &&
  a.chunk.items.every((item, i) => item.id === b.chunk.items[i]?.id && item.type === b.chunk.items[i]?.type);

/**
 * A run of rows that the browser lays out, or leaves alone, as one. It is laid out once as it arrives, so that the
 * browser knows its real height: scrolling up into it later moves nothing. A chunk being worked in is laid out as
 * usual, as the containment would cut off what an editor draws outside it.
 */
const Chunk = memo(function Chunk({ chunk, myId, open }: ChunkProps) {
  const measured = useAfterPaint();
  return (
    <div
      role="presentation"
      className={cx(
        'flex flex-col gap-8',
        measured && '[content-visibility:auto] focus-within:[content-visibility:visible]',
      )}
      style={{ containIntrinsicBlockSize: `auto ${heightOf(chunk.items)}px` }}
    >
      {chunk.items.map((item) =>
        item.type === 'event' ? (
          <EventRow key={`event:${item.id}`} id={item.id} />
        ) : (
          <CommentRow key={`comment:${item.id}`} id={item.id} myId={myId} open={open} />
        ),
      )}
    </div>
  );
}, sameRows);

/** `true` once the first draw of the component is on screen. */
function useAfterPaint(): boolean {
  const [painted, setPainted] = useState(false);
  useEffect(() => {
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setPainted(true));
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return painted;
}

const EventRow = memo(function EventRow({ id }: { id: string }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: an item of the `role="list"` above.
    <div role="listitem">
      <IssueActivity eventId={id} />
    </div>
  );
});

const CommentRow = memo(function CommentRow({ id, myId, open }: { id: string; myId: string | null; open: boolean }) {
  const comment = useRow('comment', id);
  return (
    // biome-ignore lint/a11y/useSemanticElements: an item of the `role="list"` above.
    <div role="listitem">{comment && <IssueComment comment={comment} myId={myId} open={open} />}</div>
  );
});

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
