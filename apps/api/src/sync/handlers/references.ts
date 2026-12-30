import { canonicalIssueRelation, referencedIssueKeys } from '@thrustq/shared';
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Transaction } from '../../database/database.js';
import { issue, issueAlias, issueRelation, project } from '../../database/schema.js';
import { projectVisibleTo } from '../../permission/visibility.js';
import { changes } from '../change-writer.js';
import type { MutationContext } from '../mutation.js';
import { writeRelationActivity } from './issue-relation.js';

// An issue named in a description or a comment is related to the one written on (#776). Only what a person writes in the
// app: the issue API and the importers that use it (`direct`) often carry the keys of another system.

/** The most relations one write of a text makes. */
export const MAX_REFERENCE_RELATIONS = 20;
/** The most IDs of one text that are looked up. */
const MAX_KEYS = 200;

export interface References {
  readonly relations: string[];
  readonly events: string[];
  readonly refs: string[];
}

/** The issues the keys name, by their current or an earlier ID, among those the person sees and may still change. */
async function findNamed({ tx, actor }: MutationContext, keys: readonly string[]) {
  const written = alias(project, 'written');
  const pairs = keys.map((key) => {
    const [prefix = '', number = ''] = key.split('-');
    return sql`(${prefix}, ${Number(number)})`;
  });
  return tx
    .select({
      key: sql<string>`${written.prefix} || '-' || ${issueAlias.number}`,
      id: issue.id,
      projectId: issue.projectId,
      number: issue.number,
    })
    .from(issueAlias)
    .innerJoin(written, eq(written.id, issueAlias.projectId))
    .innerJoin(issue, eq(issue.id, issueAlias.issueId))
    .innerJoin(project, eq(project.id, issue.projectId))
    .where(
      and(
        eq(written.workspaceId, actor.workspaceId),
        sql`(${written.prefix}, ${issueAlias.number}) in (${sql.join(pairs, sql`, `)})`,
        isNull(issue.deletedAt),
        isNull(project.archivedAt),
        projectVisibleTo(actor.userId, project.id),
      ),
    );
}

/**
 * Relates `issueId` to each issue that `after` names and `before` did not, unless the two have a relation already: taking
 * a relation off stays, as long as the text is not written anew. Call it before the change writer's counter is locked,
 * and `recordReferences` with the rest of the changes.
 */
export async function relateReferences(
  context: MutationContext,
  issueId: string,
  before: string,
  after: string,
): Promise<References> {
  const made: References = { relations: [], events: [], refs: [] };
  if (context.direct || context.external) return made;
  const known = new Set(referencedIssueKeys(before));
  const keys = referencedIssueKeys(after)
    .filter((key) => !known.has(key))
    .slice(0, MAX_KEYS);
  if (keys.length === 0) return made;

  const { tx, actor } = context;
  const [own] = await tx
    .select({ id: issue.id, projectId: issue.projectId, number: issue.number })
    .from(issue)
    .where(eq(issue.id, issueId));
  if (!own) return made;
  const byKey = new Map((await findNamed(context, keys)).map((row) => [row.key, row]));
  const named = [
    ...new Map(
      keys.flatMap((key) => {
        const found = byKey.get(key);
        return found && found.id !== issueId ? [[found.id, found] as const] : [];
      }),
    ).values(),
  ];
  if (named.length === 0) return made;

  const ids = named.map((row) => row.id);
  const existing = await tx
    .select({ first: issueRelation.issueId, second: issueRelation.relatedIssueId })
    .from(issueRelation)
    .where(
      or(
        and(eq(issueRelation.issueId, issueId), inArray(issueRelation.relatedIssueId, ids)),
        and(eq(issueRelation.relatedIssueId, issueId), inArray(issueRelation.issueId, ids)),
      ),
    );
  const related = new Set(existing.flatMap((row) => [row.first, row.second]));

  for (const other of named.filter((row) => !related.has(row.id)).slice(0, MAX_REFERENCE_RELATIONS)) {
    const key = canonicalIssueRelation({ issue_id: issueId, related_issue_id: other.id, type: 'related' });
    const [created] = await tx
      .insert(issueRelation)
      .values({
        workspaceId: actor.workspaceId,
        issueId: key.issue_id,
        relatedIssueId: key.related_issue_id,
        type: key.type,
        createdBy: actor.userId,
      })
      .onConflictDoNothing()
      .returning({ id: issueRelation.id });
    if (!created) continue;
    const activity = await writeRelationActivity(context, 'relation_added', key, { first: own, second: other });
    made.relations.push(created.id);
    made.events.push(...activity.events);
    made.refs.push(...activity.refs);
  }
  return made;
}

export async function recordReferences(tx: Transaction, { relations, events, refs }: References): Promise<void> {
  if (relations.length === 0) return;
  await changes.upsert(tx, 'issue_relation', relations);
  await changes.upsert(tx, 'activity_event', events);
  await changes.upsert(tx, 'activity_event_ref', refs);
}
