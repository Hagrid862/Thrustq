import { canonicalIssueRelation, type IssueRelationKey, issueRelationSide } from '@thrustq/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { Issue } from '../../database/schema.js';
import { activityEventRef, issue, issueRelation } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import type { MutationContext, MutationHandler } from '../mutation.js';
import { writeActivity } from './activity.js';
import { assertProjectNotArchived } from './checks.js';
import { issueSetStatus } from './issue.js';

// Relations between issues (#424, P15): `issue_relation.add` and `issue_relation.remove`, offline, for any member who
// can see both issues. A relation is stored once for both sides, and both issues get an Activity entry.
//
// Lock order, as in `issue.move`: the two issue rows, `for update` in one statement in id order (so two relations
// between the same issues, or a relation and a move of either, run one after the other), then the relation's own
// rows, and the change writer's counter last.

type End = Pick<Issue, 'id' | 'projectId' | 'number'>;

interface Ends {
  /** The issue the arguments name first (`issue_id`), and the one they name second (`related_issue_id`). */
  readonly first: End;
  readonly second: End;
}

/**
 * Steps 3 and 5 for both issues: each visible (`not_found` for one that doesn't exist, is in another workspace or in a
 * project the person can't see, so an id says nothing about issues they can't see), neither project archived.
 */
export async function lockVisibleEnds(
  { tx, actor, permissions }: MutationContext,
  issueId: string,
  relatedIssueId: string,
): Promise<Ends> {
  await tx
    .select({ id: issue.id })
    .from(issue)
    .where(inArray(issue.id, [issueId, relatedIssueId]))
    .orderBy(issue.id)
    .for('update');
  const first = await permissions.assertCanSeeIssue(tx, actor, issueId);
  const second = await permissions.assertCanSeeIssue(tx, actor, relatedIssueId);
  await assertProjectNotArchived(tx, first.projectId);
  if (second.projectId !== first.projectId) await assertProjectNotArchived(tx, second.projectId);
  return { first, second };
}

/**
 * One Activity entry on each issue, with the other issue named by an `activity_event_ref` (its project and number):
 * `data` never names another issue, so a person who sees only one side reads "added a relation" and nothing more, and
 * the ref reaches only people who see both projects (decision 30). Returns the ids of the entries and of their refs,
 * for the caller's changes.
 */
export async function writeRelationActivity(
  context: MutationContext,
  kind: 'relation_added' | 'relation_removed',
  key: IssueRelationKey,
  { first, second }: Ends,
): Promise<{ events: string[]; refs: string[] }> {
  const events: string[] = [];
  const refs: string[] = [];
  for (const [own, other] of [
    [first, second],
    [second, first],
  ] as const) {
    const side = issueRelationSide(key, own.id);
    if (side === null) throw new Error('The relation is not about its own issue');
    const eventId = await writeActivity(context, own.id, kind, { type: side });
    const [ref] = await context.tx
      .insert(activityEventRef)
      .values({ activityEventId: eventId, side: 'other', projectId: other.projectId, number: other.number })
      .returning({ id: activityEventRef.id });
    if (!ref) throw new Error('The activity reference was not written');
    events.push(eventId);
    refs.push(ref.id);
  }
  return { events, refs };
}

function find(context: MutationContext, key: IssueRelationKey) {
  return context.tx
    .select()
    .from(issueRelation)
    .where(
      and(
        eq(issueRelation.issueId, key.issue_id),
        eq(issueRelation.relatedIssueId, key.related_issue_id),
        eq(issueRelation.type, key.type),
      ),
    )
    .then((rows) => rows[0] ?? null);
}

/**
 * `issue_relation.add` (offline). `related` is stored once, in id order, so `A related B` and `B related A` are one row.
 * A relation that already exists, added by someone else at the same time or by a second device, is a
 * [no-op](sync-protocol.md#no-ops): nothing written, no Activity. Otherwise the row, one `relation_added` entry on each
 * issue and its refs are written.
 */
export const issueRelationAdd: MutationHandler<'issue_relation.add'> = async (args, context) => {
  const { tx, actor } = context;
  const ends = await lockVisibleEnds(context, args.issue_id, args.related_issue_id);
  const key = canonicalIssueRelation(args);
  if (await find(context, key)) return {};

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
  if (!created) return {};

  const { events, refs } = await writeRelationActivity(context, 'relation_added', key, ends);
  await changes.upsert(tx, 'issue_relation', created.id);
  await changes.upsert(tx, 'activity_event', events);
  await changes.upsert(tx, 'activity_event_ref', refs);
  return {};
};

/**
 * `issue_relation.remove` (offline). Named by the same arguments as the add, so a client that never saw the row's id
 * can send it. A relation that isn't there is a no-op. Otherwise the row is deleted and one `relation_removed` entry is
 * written on each issue.
 */
export const issueRelationRemove: MutationHandler<'issue_relation.remove'> = async (args, context) => {
  const { tx } = context;
  const ends = await lockVisibleEnds(context, args.issue_id, args.related_issue_id);
  const key = canonicalIssueRelation(args);
  const existing = await find(context, key);
  if (!existing) return {};

  const removed = await tx.delete(issueRelation).where(eq(issueRelation.id, existing.id)).returning();
  const { events, refs } = await writeRelationActivity(context, 'relation_removed', key, ends);
  await changes.delete(tx, 'issue_relation', removed);
  await changes.upsert(tx, 'activity_event', events);
  await changes.upsert(tx, 'activity_event_ref', refs);
  return {};
};

/**
 * `issue.mark_duplicate` (offline): the Duplicate status and the `duplicate_of` relation in one, as `issue.set_status`
 * and `issue_relation.add` write them. Both issues are locked first, in the order a relation takes them.
 */
export const issueMarkDuplicate: MutationHandler<'issue.mark_duplicate'> = async (
  { issue_id, duplicate_of_id },
  context,
) => {
  await lockVisibleEnds(context, issue_id, duplicate_of_id);
  await issueSetStatus({ issue_id, status: 'duplicate' }, context);
  await issueRelationAdd({ issue_id, related_issue_id: duplicate_of_id, type: 'duplicate_of' }, context);
  return {};
};
