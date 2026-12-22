import type { WebhookEvent } from '@thrustq/shared';
import { and, desc, eq, type SQL, sql } from 'drizzle-orm';
import { type Client, isAnyUuid } from '../database/database.js';
import { activityEvent, activityEventRef, issue, issueAlias, project } from '../database/schema.js';
import { keyOf } from '../issue-api/issue-views.js';

// What a webhook of a team may see (P12). An event belongs to the team the issue was in **when it happened**, not the one
// it is in when it is read from the log or sent. A project never changes its team (D12) and every move is in the
// Activity, so the team of any past event can be read back.

export interface EventTeams {
  /** The team of the issue's project right after the transaction that wrote the event. */
  readonly teamId: string;
  /** For an event written by a move itself: the team of the project the issue left. */
  readonly fromTeamId: string | null;
}

export async function eventTeams(client: Client, eventIds: readonly string[]): Promise<Map<string, EventTeams>> {
  if (eventIds.length === 0) return new Map();
  // The team a `moved` entry of the same issue left. The entries are in the order they were written by their ids
  // (`uuidv7`, made while the issue is locked); those of one transaction share `created_at`.
  const teamLeft = (which: SQL) => sql`(
    select p.team_id from ${activityEvent} m
    join ${activityEventRef} r on r.activity_event_id = m.id and r.side = 'from'
    join ${project} p on p.id = r.project_id
    where m.issue_id = e.issue_id and m.kind = 'moved' and ${which}
    order by m.id limit 1)`;
  const { rows } = await client.execute<{ id: string; team_id: string; from_team_id: string | null }>(sql`
    select e.id,
      coalesce(${teamLeft(sql`m.id > e.id and m.created_at <> e.created_at`)}, now_in.team_id) as team_id,
      ${teamLeft(sql`m.created_at = e.created_at`)} as from_team_id
    from ${activityEvent} e
    join ${issue} i on i.id = e.issue_id
    join ${project} now_in on now_in.id = i.project_id
    where ${isAnyUuid(sql`e.id`, eventIds)}`);
  return new Map(rows.map((row) => [row.id, { teamId: row.team_id, fromTeamId: row.from_team_id }]));
}

/** Whether a webhook of `teamId` gets the event: it happened in the team, or it is a move out of it. */
export const isEventOfTeam = (teams: EventTeams, type: WebhookEvent, teamId: string): boolean =>
  teams.teamId === teamId || (type === 'issue.moved' && teams.fromTeamId === teamId);

export async function eventsOfTeam<T extends { eventId: string; type: WebhookEvent }>(
  client: Client,
  teamId: string,
  events: readonly T[],
): Promise<T[]> {
  const teams = await eventTeams(
    client,
    events.map((event) => event.eventId),
  );
  return events.filter((event) => {
    const of = teams.get(event.eventId);
    return of !== undefined && isEventOfTeam(of, event.type, teamId);
  });
}

/** The last key the issue had in a project of the team, or null when it never was in one. */
export async function lastKeyInTeam(client: Client, issueId: string, teamId: string): Promise<string | null> {
  const [row] = await client
    .select({ prefix: project.prefix, number: issueAlias.number })
    .from(issueAlias)
    .innerJoin(project, eq(project.id, issueAlias.projectId))
    .where(and(eq(issueAlias.issueId, issueId), eq(project.teamId, teamId)))
    .orderBy(desc(issueAlias.id))
    .limit(1);
  return row ? keyOf(row.prefix, row.number) : null;
}

/** Those of the issues that are in a project of the team now. */
export async function issuesOfTeam(client: Client, teamId: string, issueIds: readonly string[]): Promise<Set<string>> {
  if (issueIds.length === 0) return new Set();
  const rows = await client
    .select({ id: issue.id })
    .from(issue)
    .innerJoin(project, eq(project.id, issue.projectId))
    .where(and(isAnyUuid(issue.id, issueIds), eq(project.teamId, teamId)));
  return new Set(rows.map((row) => row.id));
}
