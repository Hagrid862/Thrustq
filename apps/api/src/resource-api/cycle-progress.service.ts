import { Injectable } from '@nestjs/common';
import {
  type CycleProgress,
  type CycleSlice,
  cycleBreakdown,
  cycleCounts,
  cycleDays,
  cyclePoints,
  cycleStage,
  cycleStanding,
  namedSlices,
  utcDate,
} from '@thrustq/shared';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { RequestUser } from '../actor/actor-resolver.js';
import { Database, isAnyUuid } from '../database/database.js';
import { activityEvent, issue, issueLabel, label, project, team } from '../database/schema.js';
import { personRefs } from '../issue-api/issue-views.js';
import { projectVisibleTo } from '../permission/visibility.js';
import { ResourceRows } from './resource-rows.service.js';

/** The entries that say which cycle an issue was in, and with which status. */
const HISTORY_KINDS = ['cycle_changed', 'cycle_rollover', 'status_changed'] as const;

/**
 * How far a cycle is (`GET /api/cycles/{cycleId}/progress`): the numbers, the days of the burn-up and the breakdown, by
 * the rules of the web app's cycle pages (`cycle-progress.ts` of shared) over the issues the caller can see (P2).
 */
@Injectable()
export class CycleProgressReader {
  constructor(
    private readonly database: Database,
    private readonly rows: ResourceRows,
  ) {}

  /** 404 for a cycle the caller does not see, like the cycle itself. */
  async read(user: RequestUser, cycleId: string): Promise<CycleProgress> {
    const workspaceId = await this.rows.locate(user, 'cycle', cycleId);
    const cycle = await this.rows.one(user, workspaceId, 'cycle', cycleId);
    const today = utcDate(new Date());

    return this.database.snapshot(async (tx) => {
      // The issues that are, or ever were, in the cycle. One that has since moved to another team still names it.
      // A union, not an `or` with `issue.cycle_id`: each part is found by its index, where an `or` reads every issue of
      // the workspace. The kinds are written out so the planner can prove the partial indexes hold.
      const named = sql`(
        select ${issue.id} from ${issue} where ${issue.cycleId} = ${cycle.id}
        union
        select ${activityEvent.issueId} from ${activityEvent}
        where ${activityEvent.kind} in ('cycle_changed', 'cycle_rollover')
          and (${activityEvent.data}->>'to' = ${cycle.id} or ${activityEvent.data}->>'from' = ${cycle.id}))`;
      const found = await tx
        .select({
          id: issue.id,
          status: issue.status,
          priority: issue.priority,
          assigneeId: issue.assigneeId,
          projectId: issue.projectId,
          projectName: project.name,
          cycleId: issue.cycleId,
          estimate: issue.estimate,
          createdAt: issue.createdAt,
        })
        .from(issue)
        .innerJoin(project, eq(project.id, issue.projectId))
        .where(
          and(
            eq(project.workspaceId, workspaceId),
            isNull(issue.deletedAt),
            projectVisibleTo(user.userId, issue.projectId),
            sql`${issue.id} in ${named}`,
          ),
        );
      const ids = found.map((row) => row.id);

      const events =
        ids.length === 0
          ? []
          : await tx
              .select({
                issueId: activityEvent.issueId,
                kind: activityEvent.kind,
                data: activityEvent.data,
                createdAt: activityEvent.createdAt,
              })
              .from(activityEvent)
              .where(and(isAnyUuid(activityEvent.issueId, ids), inArray(activityEvent.kind, [...HISTORY_KINDS])))
              .orderBy(asc(activityEvent.createdAt), asc(activityEvent.id));
      const activity = new Map<string, { kind: string; data: unknown; created_at: string }[]>();
      for (const event of events) {
        const list = activity.get(event.issueId) ?? [];
        list.push({ kind: event.kind, data: event.data, created_at: event.createdAt.toISOString() });
        activity.set(event.issueId, list);
      }

      const history = found.map((row) => ({
        row,
        issue: { status: row.status, cycle_id: row.cycleId, created_at: row.createdAt.toISOString() },
        activity: activity.get(row.id) ?? [],
      }));
      const standing = cycleStanding(cycle, history, today);

      const labelRows =
        standing.length === 0
          ? []
          : await tx
              .select({ issueId: issueLabel.issueId, id: label.id, name: label.name })
              .from(issueLabel)
              .innerJoin(label, eq(label.id, issueLabel.labelId))
              .where(
                isAnyUuid(
                  issueLabel.issueId,
                  standing.map(({ item }) => item.row.id),
                ),
              );
      const labelNames = new Map(labelRows.map((row) => [row.id, row.name]));
      const labelsOf = new Map<string, string[]>();
      for (const row of labelRows) labelsOf.set(row.issueId, [...(labelsOf.get(row.issueId) ?? []), row.id]);

      const breakdown = cycleBreakdown(
        standing.map(({ item: { row }, status }) => ({
          status,
          assigneeId: row.assigneeId,
          priority: row.priority,
          projectId: row.projectId,
          labelIds: labelsOf.get(row.id) ?? [],
        })),
      );
      const people = await personRefs(
        tx,
        workspaceId,
        breakdown.assignees.flatMap(({ key }) => (key === null ? [] : [key])),
      );
      const projectNames = new Map(found.map((row) => [row.projectId, row.projectName]));
      // Sorted by what people read; "none" and a person who has left have no name to give.
      const shares = (slices: readonly CycleSlice[], nameOf: (id: string) => string | null | undefined) =>
        namedSlices(slices, (key) => (key === null ? '' : (nameOf(key) ?? ''))).map(
          ({ key, name, scope, started, completed }) => ({ id: key, name: name || null, scope, started, completed }),
        );

      const [owner] = await tx.select({ scale: team.estimateScale }).from(team).where(eq(team.id, cycle.team_id));

      return {
        cycle_id: cycle.id,
        team_id: cycle.team_id,
        number: cycle.number,
        name: cycle.name,
        starts_on: cycle.starts_on,
        ends_on: cycle.ends_on,
        state: cycleStage(cycle, today),
        ...cycleCounts(standing.map(({ status }) => status)),
        points:
          owner && owner.scale !== 'none'
            ? cyclePoints(standing.map(({ item: { row }, status }) => ({ status, estimate: row.estimate })))
            : null,
        days: cycleDays(cycle, history, today),
        assignees: shares(breakdown.assignees, (id) => people.get(id)?.name),
        labels: shares(breakdown.labels, (id) => labelNames.get(id)),
        projects: shares(breakdown.projects, (id) => projectNames.get(id)),
        priorities: breakdown.priorities.map(({ key, scope, started, completed }) => ({
          priority: key as CycleProgress['priorities'][number]['priority'],
          scope,
          started,
          completed,
        })),
      };
    });
  }
}
