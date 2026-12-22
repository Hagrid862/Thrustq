import { Injectable, NotFoundException } from '@nestjs/common';
import type { ActivityEventKind, Comment, Issue, IssueSummary, PersonRef, WebhookEvent } from '@thrustq/shared';
import { and, eq } from 'drizzle-orm';
import { Database, isAnyUuid } from '../database/database.js';
import { activityEventRef, project } from '../database/schema.js';
import { IssueReader } from '../issue-api/issue-reader.service.js';
import { keyOf, personRefs } from '../issue-api/issue-views.js';
import { projectVisibleTo } from '../permission/visibility.js';
import { type ChangedField, changedFieldOf } from './webhook-events.js';

/** An event of the change log, as the delivery has it: what happened, to what, and when. */
export interface WebhookEventSource {
  /** The id of the Activity entry: the id of the event, the same for every webhook and every attempt. */
  readonly id: string;
  readonly type: WebhookEvent;
  readonly kind: ActivityEventKind;
  readonly issueId: string;
  readonly commentId: string | null;
  readonly data: Record<string, unknown>;
  /** Who made the change. */
  readonly actorId: string;
  /** The event's `seq` in the change log, or null for one queued before it was kept. */
  readonly seq: number | null;
  readonly createdAt: Date;
}

/** The request body of a delivery. Snake case, like the issue API whose shapes `data` holds. */
export interface WebhookPayload {
  id: string;
  type: WebhookEvent;
  created_at: string;
  workspace_id: string;
  /** Grows with every change of the workspace: the order of two events. Gaps are normal. */
  seq?: number;
  /** Who made the change, so that a receiver that writes back can ignore its own writes. */
  actor: PersonRef;
  data: Record<string, unknown>;
}

export type PayloadResult =
  | { readonly payload: WebhookPayload }
  /** Nothing is sent: the creator can't see what the event is about, or it no longer exists. */
  | { readonly skipped: 'not_visible' | 'gone' };

const summaryOf = ({ creator, description, description_version, sub_issues, relations, ...summary }: Issue) => {
  void [creator, description, description_version, sub_issues, relations];
  return summary satisfies IssueSummary;
};

/**
 * Builds the payload of an event **as the webhook's creator sees the workspace now** (P12), every time an attempt is
 * made: the issue and the comment are read through the issue API's own reader, whose every query goes through the
 * visibility rule of the sync pull. An issue in a project the creator can't see is `404` there, and the event is
 * skipped: it is not sent, and nothing about it (a key, a title, a count) is in any other payload.
 */
@Injectable()
export class WebhookPayloads {
  constructor(
    private readonly database: Database,
    private readonly reader: IssueReader,
  ) {}

  async build(creatorId: string, workspaceId: string, event: WebhookEventSource): Promise<PayloadResult> {
    let issue: Issue;
    try {
      issue = await this.reader.issueNow(creatorId, event.issueId, workspaceId);
    } catch (error) {
      if (error instanceof NotFoundException) return { skipped: 'not_visible' };
      throw error;
    }
    const data = await this.dataOf(creatorId, workspaceId, event, issue);
    if (!data) return { skipped: 'gone' };
    const people = await personRefs(this.database.db, workspaceId, [event.actorId]);
    return {
      payload: {
        id: event.id,
        type: event.type,
        created_at: event.createdAt.toISOString(),
        workspace_id: workspaceId,
        ...(event.seq !== null && { seq: event.seq }),
        actor: people.get(event.actorId) ?? { id: event.actorId, name: null },
        data,
      },
    };
  }

  private async dataOf(
    creatorId: string,
    workspaceId: string,
    event: WebhookEventSource,
    issue: Issue,
  ): Promise<Record<string, unknown> | null> {
    switch (event.type) {
      case 'issue.created':
        return { issue };
      case 'issue.updated': {
        const changed: ChangedField | null = changedFieldOf(event.kind, event.data);
        return { issue, changes: changed ? [changed] : [] };
      }
      case 'issue.moved':
        return { issue, moved: await this.movedKeys(creatorId, event.id) };
      case 'comment.created':
      case 'comment.updated': {
        if (!event.commentId) return null;
        let comment: Comment;
        try {
          comment = await this.reader.commentNow(creatorId, workspaceId, event.commentId);
        } catch (error) {
          if (error instanceof NotFoundException) return null;
          throw error;
        }
        return { comment, issue: summaryOf(issue) };
      }
      case 'comment.deleted':
        // The row is gone: its id and its issue are all there is to say.
        return { comment: { id: event.commentId, issue_id: issue.id }, issue: summaryOf(issue) };
    }
  }

  /** The keys of the two ends of a move, each only when the creator sees that project (the pull's rule for the refs). */
  private async movedKeys(creatorId: string, eventId: string): Promise<{ from: string | null; to: string | null }> {
    const refs = await this.database.db
      .select({ side: activityEventRef.side, number: activityEventRef.number, prefix: project.prefix })
      .from(activityEventRef)
      .innerJoin(project, eq(project.id, activityEventRef.projectId))
      .where(and(isAnyUuid(activityEventRef.activityEventId, [eventId]), projectVisibleTo(creatorId, project.id)));
    const side = (name: 'from' | 'to') => {
      const ref = refs.find((candidate) => candidate.side === name);
      return ref ? keyOf(ref.prefix, ref.number) : null;
    };
    return { from: side('from'), to: side('to') };
  }
}
