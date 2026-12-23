'use client';

import { IconMessage } from '@tabler/icons-react';
import type { SyncRow } from '@thrustq/shared';
import { memo, type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { CommandSource } from '../lib/command-menu/commands';
import { type ThreadItem, useThread } from '../lib/issue/activity';
import { type FormOwner, keptFormNames } from '../lib/kept-forms';
import { useCommentIds, useRow, useStorePartial } from '../lib/store';
import { useSyncIdentity } from '../lib/sync/provider';
import { useRegisterCommands } from './command-menu-provider';
import { CommentComposer } from './comment-composer';
import { IssueActivity } from './issue-activity';
import { IssueComment } from './issue-comment';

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
 * The rows of the thread to draw: the oldest and the newest at once, and the rest a step at a time, so that the page
 * answers in between. A row that was drawn stays. Once all are in, so is every row that comes later.
 */
function useDrawnRows(thread: readonly ThreadItem[], section: RefObject<HTMLElement | null>) {
  const [limit, setLimit] = useState(FIRST_ROWS);
  const identity = useSyncIdentity();
  const drawn = useRef(new Set<string>());
  const held = useRef<Held | null>(null);
  const total = thread.length;
  const drawingSteps = limit !== Number.POSITIVE_INFINITY;

  // What the person does can move what a step holds (an editor opens above it): the next step looks afresh. The end of
  // a press counts too, as a step can come between the pointer going down and the click that changes the page.
  useEffect(() => {
    if (!drawingSteps) return;
    const forget = () => {
      held.current = null;
    };
    const done = new AbortController();
    for (const type of ['pointerdown', 'pointerup', 'click', 'keydown', 'input']) {
      window.addEventListener(type, forget, { capture: true, signal: done.signal });
    }
    return () => done.abort();
  }, [drawingSteps]);

  useEffect(() => {
    // No rows yet, or none any more (the copy is still being read, or was reset): the next ones arrive in steps again.
    if (total === 0) {
      drawn.current.clear();
      held.current = null;
      return setLimit(FIRST_ROWS);
    }
    if (limit === Number.POSITIVE_INFINITY) return;
    // An edit that is coming back after a reload takes focus when its row is drawn, which must not be later.
    if (identity && editComingBack(identity, thread)) return setLimit(Number.POSITIVE_INFINITY);
    // The turn after the last step makes up for the text of that step that was formatted late.
    const next = limit >= total ? Number.POSITIVE_INFINITY : limit + ROWS_PER_STEP;
    const timer = setTimeout(() => {
      held.current = drawStep(section.current, held.current, () => setLimit(next));
    });
    return () => clearTimeout(timer);
  }, [limit, total, thread, identity, section]);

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
function editComingBack(owner: FormOwner, thread: readonly ThreadItem[]): boolean {
  const kept = new Set(keptFormNames(owner, 'comment:'));
  return kept.size > 0 && thread.some((item) => item.type === 'comment' && kept.has(`comment:${item.id}`));
}

/** What a step held in place, where on screen it was, and how far the page was scrolled after it. */
type Held = { element: Element; top: number; scrollTop: number };

/**
 * What the person is looking at: the comment box while it is on screen, or else the first row on screen. Where only the
 * room for rows still to come is on screen, the first row after it, so that the person stays as far from the newest as
 * they were. The rows are in the order of the page, so the first one is found without measuring them all.
 */
function inView(section: HTMLElement, main: HTMLElement): Element | null {
  const composer = composerField(section);
  const box = composer?.getBoundingClientRect();
  if (composer && box && box.bottom > 0 && box.top < window.innerHeight) return composer;
  const rows = section.querySelector(':scope > ul')?.children;
  if (!rows) return null;
  const top = main.getBoundingClientRect().top;
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((rows[middle] as Element).getBoundingClientRect().bottom > top) high = middle;
    else low = middle + 1;
  }
  // The room for rows still to come is blank: nothing to read there.
  while (rows[low]?.hasAttribute('aria-hidden')) low++;
  return rows[low] ?? null;
}

/**
 * Draws the next step with what the person is looking at kept where it is. Rows drawn above it are not as tall as the
 * room they had, a long run of text is formatted a turn later and grows, and not every browser holds the page still. So
 * a step also makes up for what has moved since the one before, unless the page has scrolled or the person has done
 * something. `flushSync` puts the rows in the page before it returns, so nothing comes between looking where things are
 * and drawing. In a browser that held the page still itself there is nothing left to move.
 */
function drawStep(section: HTMLElement | null, held: Held | null, draw: () => void): Held | null {
  const main = section?.closest('main');
  if (!section || !main) {
    flushSync(draw);
    return null;
  }
  const before = held?.element.isConnected && main.scrollTop === held.scrollTop ? held : null;
  const element = before?.element ?? inView(section, main);
  const top = before?.top ?? element?.getBoundingClientRect().top;
  flushSync(draw);
  if (!element || top === undefined) return null;
  const moved = element.getBoundingClientRect().top - top;
  if (moved !== 0) main.scrollTop += moved;
  // What was below the screen is looked for again: rows drawn above it may be what the person reads by then.
  return top < window.innerHeight ? { element, top, scrollTop: main.scrollTop } : null;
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
  const { rows, drawing } = useDrawnRows(partial ? NO_ROWS : thread, section);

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
    <section ref={section} aria-labelledby="issue-comments-heading" className="flex flex-col gap-8">
      <h2 id="issue-comments-heading" className="text-header-title text-text-primary">
        Activity
      </h2>
      {partial && <p className="m-0 text-small text-text-tertiary">Loading…</p>}
      {!partial && thread.length > 0 && (
        <ul aria-busy={drawing || undefined} className="m-0 flex list-none flex-col gap-8 p-0">
          {rows.map((row) =>
            'height' in row ? (
              <li key={row.key} aria-hidden style={{ height: row.height }} />
            ) : row.item.type === 'event' ? (
              <EventRow key={row.key} id={row.item.id} />
            ) : (
              <CommentRow key={row.key} id={row.item.id} myId={myId} open={!archived} />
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

const EventRow = memo(function EventRow({ id }: { id: string }) {
  return (
    // A change elsewhere in the list then costs the browser nothing here. A comment does the same for itself.
    <li className="[contain:content]">
      <IssueActivity eventId={id} />
    </li>
  );
});

const CommentRow = memo(function CommentRow({ id, myId, open }: { id: string; myId: string | null; open: boolean }) {
  const comment = useRow('comment', id);
  return <li>{comment && <IssueComment comment={comment} myId={myId} open={open} />}</li>;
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
