import { createHash } from 'node:crypto';
import { NotFoundException } from '@nestjs/common';
import type { PersonRef, WebhookEvent } from '@thrustq/shared';
import { and, eq, inArray, type SQL, sql } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { type Client, type Database, isAnyUuid, type Transaction } from '../database/database.js';
import {
  change,
  cycle,
  document,
  documentComment,
  initiative,
  initiativeUpdate,
  milestone,
  project,
  projectUpdate,
  projectUpdateComment,
  team,
  workspace,
} from '../database/schema.js';
import { personRefs } from '../issue-api/issue-views.js';
import type { PermissionService } from '../permission/permission.service.js';
import { scopeVisibleTo } from '../permission/visibility.js';
import { visibleRows } from '../resource-api/resource-rows.service.js';
import { scopeQuery } from '../sync/change-scope.js';
import { readWireRows } from '../sync/sync-rows.js';

// The webhook events of what is around issues (#713). An issue or a comment on one has its Activity to say what
// happened; these have none, so the event is read from the change log and the row's own times:
//
// - created: the row's `created_at` is the time of the change, which is the time of the transaction that wrote it.
// - updated: the row's edit time is the time of the change. A write that keeps it (a reaction on a document, its icon,
//   a counter) is no event. A document that moved to another place, or came back from the trash, is updated too.
// - deleted: the change is a delete, of a row that was not deleted already (a purge of the trash says nothing new).
//
// A cycle has no edit time, and a comment on a document has times of another clock, so any change of one that is not its
// creation or deletion is an update. For a comment that includes resolving, reopening and reacting.
//
// Reading the row at a later time than the change is safe: the times of a row only move forward, so an edit that was
// overtaken by another is one event, not two.

interface Resource {
  readonly table: PgTable & { id: PgColumn; createdAt: PgColumn };
  /** The column that moves when the row is edited. Null: every change of the row counts. */
  readonly edited: PgColumn | null;
  /** The wire key of who created it, or null when the row doesn't say. */
  readonly creator: 'author_id' | 'creator_id' | null;
}

const RESOURCES = {
  project: { table: project, edited: project.updatedAt, creator: null },
  milestone: { table: milestone, edited: milestone.updatedAt, creator: null },
  project_update: { table: projectUpdate, edited: projectUpdate.editedAt, creator: 'author_id' },
  project_update_comment: {
    table: projectUpdateComment,
    edited: projectUpdateComment.editedAt,
    creator: 'author_id',
  },
  initiative: { table: initiative, edited: initiative.updatedAt, creator: 'creator_id' },
  initiative_update: { table: initiativeUpdate, edited: initiativeUpdate.editedAt, creator: 'author_id' },
  document: { table: document, edited: document.updatedAt, creator: 'creator_id' },
  document_comment: { table: documentComment, edited: null, creator: 'author_id' },
  cycle: { table: cycle, edited: null, creator: null },
} as const satisfies Record<string, Resource>;

export type ResourceEntity = keyof typeof RESOURCES;
type Action = 'created' | 'updated' | 'deleted';

const isResourceEntity = (name: string): name is ResourceEntity => Object.hasOwn(RESOURCES, name);

/** What a resource event is about, or null for an event of an issue or of a comment on one. */
export function resourceOfEvent(type: string): { entity: ResourceEntity; action: Action } | null {
  const [entity = '', action] = type.split('.');
  return isResourceEntity(entity) ? { entity, action: action as Action } : null;
}

export interface ResourceEvent {
  readonly eventId: string;
  readonly type: WebhookEvent;
  /** The first change row of the event: where the payload is read from, and what orders the events. */
  readonly seq: number;
  /** The team it happened in, or null for one of the whole workspace. */
  readonly teamId: string | null;
}

/**
 * The id of a resource event: there is no Activity entry to take it from, so it is made of the workspace, the row and
 * the `seq` of the change. The same for every webhook and every attempt, so a receiver can drop one it has had.
 */
export function resourceEventId(workspaceId: string, entity: ResourceEntity, seq: number): string {
  const hex = createHash('sha256').update(`${workspaceId}:${entity}:${seq}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** The changes one transaction made to one row. */
type Touched = {
  entity: ResourceEntity;
  entity_id: string;
  seq: number;
  has_upsert: boolean;
  has_delete: boolean;
  project_id: string | null;
  team_id: string | null;
  previous_op: 'upsert' | 'delete' | null;
};

/** What the row says about the change at `seq`. */
interface Stamp {
  readonly seq: number;
  readonly created: boolean;
  readonly edited: boolean;
  /** A comment on a document that was deleted itself, not only its document. */
  readonly deleted: boolean;
}

async function stampsOf(
  client: Client,
  workspaceId: string,
  entity: ResourceEntity,
  seqs: readonly number[],
): Promise<Stamp[]> {
  const { table, edited }: Resource = RESOURCES[entity];
  return client
    .select({
      seq: change.seq,
      created: sql<boolean>`${table.createdAt} = ${change.createdAt}`,
      edited: edited ? sql<boolean>`coalesce(${edited} = ${change.createdAt}, false)` : sql<boolean>`true`,
      deleted:
        entity === 'document_comment' ? sql<boolean>`${documentComment.deletedAt} is not null` : sql<boolean>`false`,
    })
    .from(change)
    .innerJoin(table, eq(table.id, change.entityId))
    .where(and(eq(change.workspaceId, workspaceId), inArray(change.seq, [...seqs])));
}

function actionOf(touched: Touched, stamp: Stamp | undefined): Action | null {
  if (!touched.has_upsert) {
    if (!touched.has_delete || touched.previous_op === 'delete') return null;
    // A comment leaves every copy when its document is trashed: that is the document's event.
    return touched.entity !== 'document_comment' || stamp?.deleted ? 'deleted' : null;
  }
  // Deleted since: the delete is its own event.
  if (!stamp) return null;
  if (stamp.created) return 'created';
  // Moved (a delete under the old place, then an upsert under the new one) or back from the trash.
  if (touched.has_delete || touched.previous_op === 'delete') {
    return touched.entity === 'document_comment' ? null : 'updated';
  }
  return stamp.edited ? 'updated' : null;
}

/** The events `subscribed` asks for among the changes in `(from, to]` of the workspace, oldest first. */
export async function resourceEvents(
  tx: Transaction,
  workspaceId: string,
  from: number,
  to: number,
  subscribed: readonly WebhookEvent[],
): Promise<ResourceEvent[]> {
  const entities = [...new Set(subscribed.flatMap((type) => resourceOfEvent(type)?.entity ?? []))];
  if (entities.length === 0) return [];
  const names = sql.join(
    entities.map((entity) => sql`${entity}`),
    sql`, `,
  );
  // All of a transaction's changes of the row, also those beyond this stretch: a move writes a delete and an upsert,
  // and reading only the first would call it deleted.
  const { rows } = await tx.execute<Touched>(sql`
    with touched as (
      select distinct c.entity, c.entity_id, c.created_at from ${change} c
      where c.workspace_id = ${workspaceId} and c.seq > ${from} and c.seq <= ${to} and c.entity in (${names}))
    select t.entity, t.entity_id, own.seq::float8 as seq, own.has_upsert, own.has_delete, own.project_id, own.team_id,
      previous.op as previous_op
    from touched t
    cross join lateral (
      select min(c.seq) as seq, bool_or(c.op = 'upsert') as has_upsert, bool_or(c.op = 'delete') as has_delete,
        (array_agg(c.project_id order by c.seq desc))[1] as project_id,
        (array_agg(c.team_id order by c.seq desc))[1] as team_id
      from ${change} c
      where c.workspace_id = ${workspaceId} and c.entity = t.entity and c.entity_id = t.entity_id
        and c.created_at = t.created_at) own
    left join lateral (
      select p.op from ${change} p
      where p.workspace_id = ${workspaceId} and p.entity = t.entity and p.entity_id = t.entity_id and p.seq < own.seq
      order by p.seq desc limit 1) previous on true
    order by own.seq`);

  const stamps = new Map<number, Stamp>();
  for (const entity of entities) {
    const seqs = rows.filter((row) => row.entity === entity).map((row) => row.seq);
    if (seqs.length === 0) continue;
    for (const stamp of await stampsOf(tx, workspaceId, entity, seqs)) stamps.set(stamp.seq, stamp);
  }

  const found = rows.flatMap((row) => {
    const action = actionOf(row, stamps.get(row.seq));
    const type = `${row.entity}.${action}` as WebhookEvent;
    return action && subscribed.includes(type) ? [{ row, type }] : [];
  });
  const teams = await teamsOfProjects(
    tx,
    found.flatMap(({ row }) => (row.team_id === null && row.project_id !== null ? [row.project_id] : [])),
  );
  return found.map(({ row, type }) => ({
    eventId: resourceEventId(workspaceId, row.entity, row.seq),
    type,
    seq: row.seq,
    teamId: row.team_id ?? (row.project_id === null ? null : (teams.get(row.project_id) ?? null)),
  }));
}

async function teamsOfProjects(client: Client, projectIds: readonly string[]): Promise<Map<string, string>> {
  if (projectIds.length === 0) return new Map();
  const rows = await client
    .select({ id: project.id, teamId: project.teamId })
    .from(project)
    .where(isAnyUuid(project.id, projectIds));
  return new Map(rows.map((row) => [row.id, row.teamId]));
}

/** The body of a resource event, as the webhook's creator sees the workspace now. */
export interface ResourcePayload {
  readonly id: string;
  readonly type: WebhookEvent;
  readonly created_at: string;
  readonly workspace_id: string;
  readonly seq: number;
  readonly actor?: PersonRef;
  readonly data: Record<string, unknown>;
}

export type ResourcePayloadResult =
  | { readonly payload: ResourcePayload }
  | { readonly skipped: 'not_visible' | 'left_team' | 'gone' };

export interface ResourceDelivery {
  readonly eventId: string;
  readonly eventType: WebhookEvent;
  readonly eventSeq: number | null;
}

export interface ResourceReceiver {
  readonly creatorId: string;
  readonly workspaceId: string;
  readonly teamId: string | null;
}

/** The team a row belongs to by the scope columns, its own or its project's. */
const teamOfScope = (teamId: SQL, projectId: SQL) =>
  sql<
    string | null
  >`coalesce(${teamId}, (select ${project.teamId} from ${project} where ${project.id} = ${projectId}))`;

/**
 * Builds the payload of a resource event, every time an attempt is made. Which rows the creator sees is the sync
 * pull's rule, as for the resource API: the row as it is now for a creation and an update, and the scope of the change
 * itself for a deletion, of which nothing but the id is sent.
 */
export async function resourcePayload(
  database: Database,
  permissions: PermissionService,
  receiver: ResourceReceiver,
  delivery: ResourceDelivery,
): Promise<ResourcePayloadResult> {
  const resource = resourceOfEvent(delivery.eventType);
  const seq = delivery.eventSeq;
  if (!resource || seq === null) return { skipped: 'gone' };
  const { entity, action } = resource;
  const { creatorId, workspaceId, teamId } = receiver;
  const { creator }: Resource = RESOURCES[entity];
  try {
    return await database.snapshot(async (tx): Promise<ResourcePayloadResult> => {
      const atSeq = and(eq(change.workspaceId, workspaceId), eq(change.seq, seq), eq(change.entity, entity));
      const [event] = await tx
        .select({ entityId: change.entityId, createdAt: change.createdAt })
        .from(change)
        .where(atSeq);
      if (!event) return { skipped: 'gone' };
      const id = event.entityId;
      // Asserts the creator's membership too, which the delete below relies on.
      const visible = await visibleRows(tx, permissions, { userId: creatorId, workspaceId }, entity);
      let row: Record<string, unknown>;
      if (action === 'deleted') {
        const [seen] = await tx
          .select({ teamId: teamOfScope(sql`${change.teamId}`, sql`${change.projectId}`) })
          .from(change)
          .where(
            and(
              atSeq,
              scopeVisibleTo(creatorId, {
                projectId: sql`${change.projectId}`,
                refProjectId: sql`${change.refProjectId}`,
                teamId: sql`${change.teamId}`,
                userId: sql`${change.userId}`,
              }),
            ),
          );
        if (!seen || (teamId && seen.teamId !== teamId)) return { skipped: 'not_visible' };
        row = { id };
      } else {
        const { table }: Resource = RESOURCES[entity];
        const [seen] = await tx
          .select({ id: table.id })
          .from(table)
          .where(and(visible, eq(table.id, id)));
        if (!seen) return { skipped: 'not_visible' };
        if (teamId) {
          const { rows } = await tx.execute<{ team_id: string | null }>(sql`
            select ${teamOfScope(sql`scope.team_id`, sql`scope.project_id`)} as team_id
            from (${scopeQuery(entity)}) as scope where scope.id = ${id}`);
          if (rows[0]?.team_id !== teamId) return { skipped: 'left_team' };
        }
        const wire = (await readWireRows(tx, entity, [id])).get(id);
        if (!wire) return { skipped: 'gone' };
        row = wire;
      }
      const actorId = action === 'created' && creator ? (row[creator] as string) : null;
      const actor = actorId ? (await personRefs(tx, workspaceId, [actorId])).get(actorId) : undefined;
      return {
        payload: {
          id: delivery.eventId,
          type: delivery.eventType,
          created_at: event.createdAt.toISOString(),
          workspace_id: workspaceId,
          seq,
          ...(actorId && { actor: actor ?? { id: actorId, name: null } }),
          data: { [entity]: row },
        },
      };
    });
  } catch (error) {
    // The creator is no member any more.
    if (error instanceof NotFoundException) return { skipped: 'not_visible' };
    throw error;
  }
}

const at = (payload: ResourcePayload) => Date.parse(payload.created_at);

/** What a chat message says about a resource event, or that the channel must not hear of it. */
export type ResourceChat =
  | { readonly skipped: 'private_project' | 'gone' }
  | {
      readonly resource: { readonly title: string; readonly url: string } | null;
      readonly excerpt: string | undefined;
    };

/**
 * The title, link and text of a resource event for a chat channel. A channel has readers the webhook's maker did not
 * pick one by one, so what is in a private project, or in a private team, is left out unless an owner chose to include
 * it: asked of the place of the change and of the place the row is in now.
 */
export async function resourceChat(
  client: Client,
  appUrl: string,
  hook: { readonly workspaceId: string; readonly includePrivate: boolean },
  payload: ResourcePayload,
): Promise<ResourceChat> {
  const resource = resourceOfEvent(payload.type);
  if (!resource) return { skipped: 'gone' };
  const { entity, action } = resource;
  const [event] = await client
    .select({ projectId: change.projectId, teamId: change.teamId })
    .from(change)
    .where(and(eq(change.workspaceId, hook.workspaceId), eq(change.seq, payload.seq), eq(change.entity, entity)));
  const [space] = await client
    .select({ slug: workspace.slug })
    .from(workspace)
    .where(eq(workspace.id, hook.workspaceId));
  if (!event || !space) return { skipped: 'gone' };

  const row = (payload.data[entity] ?? {}) as Record<string, string | number | null | undefined>;
  const rowId = (key: string) => (typeof row[key] === 'string' ? (row[key] as string) : null);
  const [documentRow] =
    entity === 'document_comment' && action !== 'deleted'
      ? await client
          .select({ id: document.id, title: document.title, projectId: document.projectId, teamId: document.teamId })
          .from(document)
          .where(eq(document.id, rowId('document_id') as string))
      : [];
  const projectIds = [
    event.projectId,
    entity === 'project' ? rowId('id') : rowId('project_id'),
    documentRow?.projectId ?? null,
  ].filter((id) => id !== null);
  const projects = projectIds.length
    ? await client
        .select({
          id: project.id,
          name: project.name,
          prefix: project.prefix,
          access: project.access,
          teamId: project.teamId,
        })
        .from(project)
        .where(isAnyUuid(project.id, projectIds))
    : [];
  // A project of a private team is as private as the team: its people are the only ones who see it.
  const teamIds = [
    event.teamId,
    entity === 'project' ? null : rowId('team_id'),
    documentRow?.teamId ?? null,
    ...projects.map((found) => found.teamId),
  ].filter((id) => id !== null);
  const teams = teamIds.length
    ? await client
        .select({ id: team.id, name: team.name, access: team.access })
        .from(team)
        .where(isAnyUuid(team.id, teamIds))
    : [];
  if (!hook.includePrivate && [...projects, ...teams].some((place) => place.access === 'private')) {
    return { skipped: 'private_project' };
  }
  if (action === 'deleted') return { resource: null, excerpt: undefined };

  const base = `${appUrl}/${space.slug}`;
  const of = projects.find((candidate) => candidate.id === rowId(entity === 'project' ? 'id' : 'project_id'));
  const overview = of && { title: of.name, url: `${base}/project/${of.prefix}/overview` };
  const initiativePage = async (id: string | null) => {
    if (!id) return undefined;
    const [found] = await client.select({ name: initiative.name }).from(initiative).where(eq(initiative.id, id));
    return found && { title: found.name, url: `${base}/initiative/${id}` };
  };
  // Resolving or reacting to a comment on a document is an update too, and does not post its text again. A change that
  // edited the text left `edited_at` no earlier than itself.
  const quoted =
    entity !== 'document_comment' || action === 'created' || Date.parse(rowId('edited_at') ?? '') >= at(payload);
  const text = quoted ? (rowId('body') ?? undefined) : undefined;
  let target: { title: string; url: string } | undefined;
  switch (entity) {
    case 'project':
    case 'project_update':
    case 'project_update_comment':
      target = overview;
      break;
    case 'milestone':
      target = overview && { title: rowId('name') ?? overview.title, url: overview.url };
      break;
    case 'initiative':
      target = await initiativePage(rowId('id'));
      break;
    case 'initiative_update':
      target = await initiativePage(rowId('initiative_id'));
      break;
    case 'document':
      target = { title: rowId('title') ?? 'Untitled', url: `${base}/documents/${rowId('id')}` };
      break;
    case 'document_comment':
      target = documentRow && { title: documentRow.title, url: `${base}/documents/${documentRow.id}` };
      break;
    case 'cycle': {
      const of = teams.find((candidate) => candidate.id === rowId('team_id'));
      target = of && {
        title: `${row.number} of ${of.name}`,
        url: `${base}/team/${of.id}/cycle/${row.number}`,
      };
      break;
    }
  }
  return target ? { resource: target, excerpt: text } : { skipped: 'gone' };
}
