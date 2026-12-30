import { Injectable, NotFoundException } from '@nestjs/common';
import type { ActivityEventKind, Comment, Issue, IssueSummary, PersonRef, WebhookEvent } from '@thrustq/shared';
import { and, eq } from 'drizzle-orm';
import { Database, isAnyUuid } from '../database/database.js';
import { activityEventRef, issue, project } from '../database/schema.js';
import { IssueReader } from '../issue-api/issue-reader.service.js';
import { keyOf, personRefs } from '../issue-api/issue-views.js';
import { projectVisibleTo } from '../permission/visibility.js';
import { type ChangedField, changedFieldOf } from './webhook-events.js';
import { type EventTeams, eventTeams, isEventOfTeam, issuesOfTeam, lastKeyInTeam } from './webhook-scope.js';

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

/** The team of a team's webhook, and where the event it is about happened. */
type TeamScope = EventTeams & { readonly id: string };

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
  /**
   * Nothing is sent: it is outside what the webhook sees (its creator, its team), the issue has left the webhook's team
   * since, or it no longer exists.
   */
  | { readonly skipped: 'not_visible' | 'left_team' | 'gone' };

const summaryOf = ({ creator, description, description_version, sub_issues, relations, ...summary }: Issue) => {
  void [creator, description, description_version, sub_issues, relations];
  return summary satisfies IssueSummary;
};

/**
 * Builds the payload of an event **as the webhook's creator sees the workspace now** (P12), every time an attempt is
 * made: the issue and the comment are read through the issue API's own reader, whose every query goes through the
 * visibility rule of the sync pull. An issue in a project the creator can't see is `404` there, and the event is
 * skipped: it is not sent, and nothing about it (a key, a title, a count) is in any other payload.
 *
 * A webhook of a team is narrowed again at every attempt (`webhook-scope.ts`): an event of another team is skipped, and
 * the other end of a relation or a move outside the team is left out. An event can wait long (a retry, a pause, a
 * `429`) and the issue leave the team meanwhile: then nothing is sent, except for the move that took it out, which
 * carries only the issue's id and the last key it had in the team.
 */
const isCommentText = (type: WebhookEventSource['type']) => type === 'comment.created' || type === 'comment.updated';

@Injectable()
export class WebhookPayloads {
  constructor(
    private readonly database: Database,
    private readonly reader: IssueReader,
  ) {}

  async build(
    creatorId: string,
    workspaceId: string,
    event: WebhookEventSource,
    teamId: string | null = null,
  ): Promise<PayloadResult> {
    let team: TeamScope | null = null;
    if (teamId) {
      const of = (await eventTeams(this.database.db, [event.id])).get(event.id);
      if (!of || !isEventOfTeam(of, event.type, teamId)) return { skipped: 'not_visible' };
      team = { ...of, id: teamId };
    }
    // An issue in the trash has no reader: only its key is sent.
    if (event.type === 'issue.deleted') {
      const gone = await this.deleted(creatorId, workspaceId, event.issueId);
      if (!gone) return { skipped: 'not_visible' };
      // Restored and moved while this waited: the key it has now is another team's.
      if (team && gone.teamId !== team.id) return { skipped: 'left_team' };
      return { payload: await this.payload(workspaceId, event, { issue: { id: gone.id, key: gone.key } }) };
    }
    let issue: Issue;
    try {
      issue = await this.reader.issueNow(creatorId, event.issueId, workspaceId);
    } catch (error) {
      if (error instanceof NotFoundException) return { skipped: 'not_visible' };
      throw error;
    }
    // Checked on the issue as it is about to be sent.
    let data: Record<string, unknown> | null;
    if (team && issue.project.team_id !== team.id) {
      const movedOut = event.type === 'issue.moved' && team.fromTeamId === team.id && team.teamId !== team.id;
      if (!movedOut) return { skipped: 'left_team' };
      data = await this.moveOut(creatorId, event, team);
    } else {
      data = await this.dataOf(creatorId, workspaceId, event, team ? await this.within(issue, team.id) : issue, team);
    }
    if (!data) return { skipped: 'gone' };
    // A comment is read after the issue: it can have moved, and the comment been edited, between the two reads.
    if (
      team &&
      isCommentText(event.type) &&
      !(await issuesOfTeam(this.database.db, team.id, [event.issueId])).has(event.issueId)
    )
      return { skipped: 'left_team' };
    return { payload: await this.payload(workspaceId, event, data) };
  }

  private async payload(
    workspaceId: string,
    event: WebhookEventSource,
    data: Record<string, unknown>,
  ): Promise<WebhookPayload> {
    const people = await personRefs(this.database.db, workspaceId, [event.actorId]);
    return {
      id: event.id,
      type: event.type,
      created_at: event.createdAt.toISOString(),
      workspace_id: workspaceId,
      ...(event.seq !== null && { seq: event.seq }),
      actor: people.get(event.actorId) ?? { id: event.actorId, name: null },
      data,
    };
  }

  /** The id and key of an issue the creator may hear was deleted: one in a project they see. */
  private async deleted(
    creatorId: string,
    workspaceId: string,
    issueId: string,
  ): Promise<{ id: string; key: string; teamId: string } | null> {
    const [row] = await this.database.db
      .select({ prefix: project.prefix, number: issue.number, teamId: project.teamId })
      .from(issue)
      .innerJoin(project, eq(project.id, issue.projectId))
      .where(and(eq(issue.id, issueId), eq(project.workspaceId, workspaceId), projectVisibleTo(creatorId, project.id)));
    return row ? { id: issueId, key: keyOf(row.prefix, row.number), teamId: row.teamId } : null;
  }

  /** The issue without the relations whose other end is not in the team. */
  private async within(issue: Issue, teamId: string): Promise<Issue> {
    const inTeam = await issuesOfTeam(
      this.database.db,
      teamId,
      issue.relations.map((relation) => relation.issue.id),
    );
    return { ...issue, relations: issue.relations.filter((relation) => inTeam.has(relation.issue.id)) };
  }

  /**
   * The move that took the issue out of the team: its id, the last key it had there and the move. Nothing is read from
   * the issue as it is now.
   */
  private async moveOut(
    creatorId: string,
    event: WebhookEventSource,
    team: TeamScope,
  ): Promise<Record<string, unknown> | null> {
    const key = await lastKeyInTeam(this.database.db, event.issueId, team.id);
    if (!key) return null;
    return { issue: { id: event.issueId, key }, moved: await this.movedKeys(creatorId, event.id, team.id) };
  }

  private changesOf(event: WebhookEventSource, team: TeamScope | null): ChangedField[] {
    const changed = changedFieldOf(event.kind, event.data);
    if (!changed) return [];
    // A move takes the parent away: the old one is in the project it left, which may be another team's.
    const foreign = team?.fromTeamId && team.fromTeamId !== team.id;
    return [foreign && changed.field === 'parent' ? { ...changed, from: null } : changed];
  }

  private async dataOf(
    creatorId: string,
    workspaceId: string,
    event: WebhookEventSource,
    issue: Issue,
    team: TeamScope | null,
  ): Promise<Record<string, unknown> | null> {
    switch (event.type) {
      case 'issue.created':
        return { issue };
      case 'issue.updated':
        return { issue, changes: this.changesOf(event, team) };
      case 'issue.moved':
        return { issue, moved: await this.movedKeys(creatorId, event.id, team?.id ?? null) };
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
      // `issue.deleted` is built before the issue is read, and the other events are not of an issue.
      default:
        return null;
    }
  }

  /**
   * The keys of the two ends of a move, each only when the creator sees that project (the pull's rule for the refs), and
   * for a webhook of a team only when the project is the team's.
   */
  private async movedKeys(
    creatorId: string,
    eventId: string,
    teamId: string | null,
  ): Promise<{ from: string | null; to: string | null }> {
    const refs = await this.database.db
      .select({ side: activityEventRef.side, number: activityEventRef.number, prefix: project.prefix })
      .from(activityEventRef)
      .innerJoin(project, eq(project.id, activityEventRef.projectId))
      .where(
        and(
          isAnyUuid(activityEventRef.activityEventId, [eventId]),
          projectVisibleTo(creatorId, project.id),
          teamId ? eq(project.teamId, teamId) : undefined,
        ),
      );
    const side = (name: 'from' | 'to') => {
      const ref = refs.find((candidate) => candidate.side === name);
      return ref ? keyOf(ref.prefix, ref.number) : null;
    };
    return { from: side('from'), to: side('to') };
  }
}
