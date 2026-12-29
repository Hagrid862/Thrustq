'use client';

import { IconMessage } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { CommandSource } from '../lib/command-menu/commands';
import { cx } from '../lib/cx';
import { type ThreadItem, useThread } from '../lib/issue/activity';
import { useCommentAnchor } from '../lib/issue/comment-anchor';
import { type FormOwner, keptFormNames } from '../lib/kept-forms';
import { useCommentIds, useRow, useStorePartial } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { useArrivals } from '../lib/writing-motion';
import { useRegisterCommands } from './command-menu-provider';
import { CommentComposer } from './comment-composer';
import { CommentThread } from './comment-thread';
import { IssueActivity } from './issue-activity';

type Props = { issue: Pick<SyncRow<'issue'>, 'id' | 'project_id'> };

const NO_ROWS: readonly ThreadItem[] = [];

/*
 * A thread can hold thousands of rows. All of them are in the page, in one list, so the browser's search and a screen
 * reader reach each one, and a row that changes place is moved, not made anew: an edit that is open in it keeps its
 * text. What keeps that usable: a row is drawn again only when its own data changes, it follows neither the clock nor
 * the sync status as a whole, the browser lays each row out on its own (`contain`), and a long thread goes into the page
 * a step at a time (`useDrawnRows`).
 */

/** The oldest rows drawn with the thread itself, more than a screen holds, and how many each step after that adds. */
export const FIRST_ROWS = 100;
export const ROWS_PER_STEP = 200;
/** The newest rows are drawn from the start too: they are what is next to the composer. */
export const NEWEST_ROWS = 50;

/** About how tall a row is in px: the room it is given until it is drawn. */
const EVENT_HEIGHT = 32;
const COMMENT_HEIGHT = 80;
const ROW_GAP = 8;

const keyOf = (item: ThreadItem) => `${item.type}:${item.id}`;

/** A row of the list: one of the thread, or the room for a run of rows that are not in the page yet. */
type Drawn = { key: string; item: ThreadItem } | { key: string; height: number };

/**
 * How many of the oldest rows the thread starts with. Rows that arrive later go in above what the person may be reading,
 * and the browser has to hold that still (`overflow-anchor`). Safari and iOS before 27 do not: they draw every row at
 * once, as moving the page by hand would fight the person's own scrolling.
 */
const firstLimit = () =>
  typeof CSS !== 'undefined' && CSS.supports?.('overflow-anchor', 'auto') === true
    ? FIRST_ROWS
    : Number.POSITIVE_INFINITY;

/**
 * The rows of the thread to draw: the oldest and the newest at once, and the rest a step at a time, so that the page
 * answers in between. A row that was drawn stays. Once all are in, so is every row that comes later.
 */
function useDrawnRows(thread: readonly ThreadItem[], commentIds: readonly string[], anchor: string | null) {
  const [limit, setLimit] = useState(firstLimit);
  const identity = useSyncIdentity();
  const drawn = useRef(new Set<string>());
  const total = thread.length;

  useEffect(() => {
    // No rows yet, or none any more (the copy is still being read, or was reset): the next ones arrive in steps again.
    if (total === 0) {
      drawn.current.clear();
      return setLimit(firstLimit());
    }
    if (limit === Number.POSITIVE_INFINITY) return;
    // An edit that is coming back after a reload takes focus when its row is drawn, which must not be later. The same
    // for the comment the address points at, which is scrolled to once.
    if (limit >= total || (identity && editComingBack(identity, commentIds)) || commentIds.includes(anchor ?? '')) {
      return setLimit(Number.POSITIVE_INFINITY);
    }
    const timer = setTimeout(() => setLimit(limit + ROWS_PER_STEP));
    return () => clearTimeout(timer);
  }, [limit, total, identity, commentIds, anchor]);

  const rows: Drawn[] = [];
  let height = -ROW_GAP;
  for (const [index, item] of thread.entries()) {
    const key = keyOf(item);
    if (index < limit || index >= total - NEWEST_ROWS || drawn.current.has(key)) {
      if (height > 0) rows.push({ key: `before:${key}`, height });
      height = -ROW_GAP;
      drawn.current.add(key);
      rows.push({ key, item });
    } else {
      height += (item.type === 'event' ? EVENT_HEIGHT : COMMENT_HEIGHT) + ROW_GAP;
    }
  }
  return { rows, drawing: height > 0 || rows.some((row) => 'height' in row) };
}

const composerField = (section: HTMLElement | null) =>
  section?.querySelector<HTMLElement>('[aria-label="Add a comment"]');

/** Whether an edit of one of these comments was open when the app loaded again, and is still to come back. */
function editComingBack(owner: FormOwner, commentIds: readonly string[]): boolean {
  const kept = new Set(keptFormNames(owner, 'comment:'));
  return kept.size > 0 && commentIds.some((id) => kept.has(`comment:${id}`));
}

/**
 * The issue's Activity (F13, components.md `issue/activity`): the comments, each with its replies under it (#695), and
 * the entries of Activity in one stream, oldest first, with the composer at the bottom. A region under the heading "Activity". Someone else's new comment is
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
  const anchor = useCommentAnchor();
  const { rows, drawing } = useDrawnRows(partial ? NO_ROWS : thread, ids, anchor);
  const arrival = useArrivals(partial ? null : thread.map(keyOf));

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
              const composer = composerField(section.current);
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
    <section ref={section} aria-labelledby="issue-comments-heading" className="flex flex-col gap-2">
      <h2 id="issue-comments-heading" className="text-header-title text-text-primary">
        Activity
      </h2>
      {partial && <p className="m-0 text-small text-text-tertiary">Loading…</p>}
      {!partial && thread.length > 0 && (
        <ul aria-busy={drawing || undefined} className="m-0 flex list-none flex-col gap-2 p-0">
          {rows.map((row) =>
            'height' in row ? (
              <li key={row.key} aria-hidden className="[overflow-anchor:none]" style={{ height: row.height }} />
            ) : row.item.type === 'event' ? (
              <EventRow key={row.key} id={row.item.id} className={arrival(row.key)} />
            ) : (
              <li key={row.key} className={arrival(row.key)}>
                <CommentThread id={row.item.id} issueId={issue.id} myId={myId} open={!archived} anchor={anchor} />
              </li>
            ),
          )}
        </ul>
      )}
      <CommentComposer issueId={issue.id} archived={archived} />
      {/* Mounted once the comments are in: what was there all along is not news. */}
      {!partial && <NewCommentAnnouncer ids={ids} myId={myId} />}
    </section>
  );
}

const EventRow = memo(function EventRow({ id, className }: { id: string; className?: string }) {
  return (
    // A change elsewhere in the list then costs the browser nothing here. A comment does the same for itself.
    <li className={cx('[contain:content]', className)}>
      <IssueActivity eventId={id} />
    </li>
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
      const did = comment.parent_id === null ? 'commented' : 'replied';
      setMessage(`${author?.name?.trim() || author?.email || 'Someone'} ${did}`);
    }
  }, [fresh, newest, comment, author, myId]);

  return (
    <div aria-live="polite" className="sr-only">
      {message}
    </div>
  );
}
