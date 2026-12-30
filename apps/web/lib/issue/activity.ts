'use client';

import { type ActivityEventKind, cycleLabel, type SyncRow } from '@thrustq/shared';
import { type CommentAuthor, type Query, selectCommentAuthor, useQuery } from '../store';
import { type ActivityNames, activityText, type MoveEnd } from './activity-text';
import { estimateName } from './estimate';
import { issueKey } from './issue-key';

/** What the thread shows for each: a comment with the replies under it (#695), or one line of Activity. */
export type ThreadItem = { readonly type: 'comment' | 'event'; readonly id: string };

/**
 * Entries the thread leaves out because the comment shows itself: a posted comment, an edited one ("edited" next to
 * its time), and a thread resolved or reopened (the thread says so). A deleted comment has no row to show, so its
 * `comment_deleted` entry is the only trace and stays.
 */
const HIDDEN_KINDS: ReadonlySet<ActivityEventKind> = new Set([
  'comment_created',
  'comment_edited',
  'comment_resolved',
  'comment_unresolved',
]);

const time = (iso: string) => new Date(iso).getTime();

/**
 * The comments and the Activity of an issue in one stream, oldest first (components.md, `issue/activity`). A comment
 * comes before an entry made at the same moment. Replies are not rows of their own: they are under their thread's first
 * comment, which keeps its place. A thread whose first comment was deleted keeps the ID of that comment and takes the
 * place of its oldest reply.
 */
export function selectThread(query: Query, issueId: string): ThreadItem[] {
  const comments: { id: string; at: number }[] = [];
  const orphaned = new Set<string>();
  for (const id of query.ids('commentsByIssue', issueId)) {
    const row = query.row('comment', id);
    if (!row) continue;
    if (row.parent_id === null) comments.push({ id, at: time(row.created_at) });
    else if (!orphaned.has(row.parent_id) && !query.row('comment', row.parent_id)) {
      orphaned.add(row.parent_id);
      comments.push({ id: row.parent_id, at: time(row.created_at) });
    }
  }
  const events: { id: string; at: number }[] = [];
  for (const id of query.ids('activityByIssue', issueId)) {
    const row = query.row('activity_event', id);
    if (row && !HIDDEN_KINDS.has(row.kind)) events.push({ id, at: time(row.created_at) });
  }
  const thread: ThreadItem[] = [];
  let c = 0;
  let e = 0;
  while (c < comments.length || e < events.length) {
    const comment = comments[c];
    const event = events[e];
    if (comment && (!event || comment.at <= event.at)) {
      thread.push({ type: 'comment', id: comment.id });
      c++;
    } else if (event) {
      thread.push({ type: 'event', id: event.id });
      e++;
    }
  }
  return thread;
}

/** One line of Activity, ready to show: who, what, when. */
export type ActivityLine = {
  readonly actor: CommentAuthor | null;
  readonly actorId: string;
  readonly text: string;
  readonly createdAt: string;
  readonly kind: ActivityEventKind;
  /** A job wrote it (a cycle rollover, auto-close, auto-archive): the sentence names nobody. */
  readonly automatic: boolean;
  /** Made by the GitHub integration (#693), not by the person the entry is recorded under. */
  via?: 'github' | 'gitlab';
};

function namesOf(query: Query, issueId: string): ActivityNames {
  return {
    estimate: (value) => {
      const issue = query.row('issue', issueId);
      const project = issue ? query.row('project', issue.project_id) : undefined;
      const team = project ? query.row('team', project.team_id) : undefined;
      return estimateName(team?.estimate_scale ?? 'none', value);
    },
    person: (userId) => selectCommentAuthor(query, userId)?.name ?? null,
    label: (labelId) => query.row('label', labelId)?.name ?? null,
    issueKey: (issueId) => {
      const issue = query.row('issue', issueId);
      const project = issue ? query.row('project', issue.project_id) : undefined;
      return issue && project ? issueKey(project.prefix, issue) : null;
    },
    cycle: (cycleId) => {
      const cycle = query.row('cycle', cycleId);
      return cycle ? cycleLabel(cycle) : null;
    },
    milestone: (milestoneId) => query.row('milestone', milestoneId)?.name ?? null,
  };
}

/**
 * The end of a move, or the other issue of a relation entry, the viewer holds a reference for. The pull sends an `activity_event_ref` only for a project the
 * person can see (decision 30), so a side without one, or whose project row isn't in the copy, stays `null`: it is
 * "another project" and nothing of it is read from anywhere else.
 */
function moveEnd(query: Query, eventId: string, side: SyncRow<'activity_event_ref'>['side']): MoveEnd | null {
  for (const refId of query.ids('refsByActivity', eventId)) {
    const ref = query.row('activity_event_ref', refId);
    if (ref?.side !== side) continue;
    const project = query.row('project', ref.project_id);
    return project ? { project: project.name, key: `${project.prefix}-${ref.number}` } : null;
  }
  return null;
}

export function selectActivityLine(query: Query, eventId: string): ActivityLine | null {
  const event = query.row('activity_event', eventId);
  if (!event) return null;
  const none = { from: null, to: null, other: null };
  const ends =
    event.kind === 'moved'
      ? { ...none, from: moveEnd(query, eventId, 'from'), to: moveEnd(query, eventId, 'to') }
      : event.kind === 'relation_added' || event.kind === 'relation_removed'
        ? { ...none, other: moveEnd(query, eventId, 'other') }
        : none;
  return {
    actor: selectCommentAuthor(query, event.actor_id),
    actorId: event.actor_id,
    text: activityText(event, namesOf(query, event.issue_id), ends),
    automatic: event.kind === 'cycle_rollover' || event.data.reason === 'auto',
    createdAt: event.created_at,
    kind: event.kind,
    ...((event.data.via === 'github' || event.data.via === 'gitlab') && { via: event.data.via }),
  };
}

/** Comments and Activity of an issue as one list, oldest first. */
export function useThread(issueId: string): readonly ThreadItem[] {
  return useQuery(`thread:${issueId}`, (query) => selectThread(query, issueId));
}

/** One Activity entry as a line: `null` while its row isn't in the copy. */
export function useActivityLine(eventId: string): ActivityLine | null {
  return useQuery(`activity-line:${eventId}`, (query) => selectActivityLine(query, eventId));
}
