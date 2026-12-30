import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import type { Transaction } from '../../database/database.js';
import { issue } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import type { MutationContext, MutationHandler } from '../mutation.js';
import { writeActivity } from './activity.js';
import { assertProjectNotArchived } from './checks.js';

// Deleting, restoring and archiving an issue (docs/product/issue-lifecycle.md). Anyone who can see the issue may do
// any of them; the project must not be archived, as for every change of an issue.

/** Locks the issues in id order, the order `issue.move` and `issue.set_parent` take them in. */
async function lockIssues(tx: Transaction, ids: readonly string[]): Promise<void> {
  await tx
    .select({ id: issue.id })
    .from(issue)
    .where(inArray(issue.id, [...ids]))
    .orderBy(issue.id)
    .for('update');
}

/** The sub-issues of the issue, and the ones that were before it went to the trash. */
const childrenOf = (issueId: string) => or(eq(issue.parentId, issueId), eq(issue.detachedParentId, issueId));

/** The issue, in the trash or not: visible and, the trash being a change like any other, in a project not archived. */
async function lockWithTrash({ tx, actor, permissions }: MutationContext, issueId: string) {
  const children = await tx.select({ id: issue.id }).from(issue).where(childrenOf(issueId));
  await lockIssues(tx, [issueId, ...children.map((child) => child.id)]);
  const current = await permissions.assertCanSeeIssue(tx, actor, issueId, { includeDeleted: true });
  await assertProjectNotArchived(tx, current.projectId);
  return current;
}

/**
 * `issue.delete` (offline): the issue goes to the trash. Its sub-issues stay and become top-level issues; the link is
 * kept aside, so restoring the issue puts it back. Every local copy gets a `delete` of the issue and of every row under
 * it. Deleting an issue that is in the trash already is a no-op.
 */
export const issueDelete: MutationHandler<'issue.delete'> = async ({ issue_id }, context) => {
  const { tx, actor, now } = context;
  const current = await lockWithTrash(context, issue_id);
  if (current.deletedAt) return {};

  const children = await tx
    .update(issue)
    .set({ parentId: null, detachedParentId: issue_id })
    .where(eq(issue.parentId, issue_id))
    .returning({ id: issue.id });
  const childEvents: string[] = [];
  for (const child of children) {
    childEvents.push(await writeActivity(context, child.id, 'parent_changed', { from: issue_id, to: null }));
  }
  await tx.update(issue).set({ deletedAt: now, deletedBy: actor.userId }).where(eq(issue.id, issue_id));
  await writeActivity(context, issue_id, 'deleted', {});

  await changes.issueRows(tx, issue_id);
  if (children.length > 0) {
    await changes.upsert(
      tx,
      'issue',
      children.map((child) => child.id),
    );
    await changes.upsert(tx, 'activity_event', childEvents);
  }
  return {};
};

/**
 * Whether `issueId` may (again) be a sub-issue of `parentId`: the rules of `issue.set_parent`, with issues in the
 * trash left aside.
 */
async function canLink(tx: Transaction, issueId: string, projectId: string, parentId: string): Promise<boolean> {
  const [parent] = await tx
    .select({ projectId: issue.projectId, parentId: issue.parentId })
    .from(issue)
    .where(and(eq(issue.id, parentId), isNull(issue.deletedAt)));
  if (!parent || parent.projectId !== projectId || parent.parentId !== null) return false;
  const [subIssue] = await tx
    .select({ id: issue.id })
    .from(issue)
    .where(and(eq(issue.parentId, issueId), isNull(issue.deletedAt)))
    .limit(1);
  return !subIssue;
}

/**
 * `issue.restore` (online): takes the issue out of the trash, with its comments, labels and history. It is a sub-issue
 * again when its parent still can have it, and the sub-issues it had are linked again when they are still free. An
 * issue that isn't in the trash is a no-op.
 */
export const issueRestore: MutationHandler<'issue.restore'> = async ({ issue_id }, context) => {
  const { tx } = context;
  const [before] = await tx
    .select({ parentId: issue.parentId, detachedParentId: issue.detachedParentId })
    .from(issue)
    .where(eq(issue.id, issue_id));
  const parentId = before?.parentId ?? before?.detachedParentId ?? null;
  if (parentId) await lockIssues(tx, [issue_id, parentId]);
  const current = await lockWithTrash(context, issue_id);
  if (!current.deletedAt) return {};

  const wanted = current.parentId ?? current.detachedParentId;
  const linked = wanted !== null && (await canLink(tx, issue_id, current.projectId, wanted)) ? wanted : null;
  await tx
    .update(issue)
    // A parent that is itself in the trash is remembered: restoring it links the two again.
    .set({ deletedAt: null, deletedBy: null, parentId: linked, detachedParentId: linked ? null : wanted })
    .where(eq(issue.id, issue_id));
  if (linked !== current.parentId) {
    await writeActivity(context, issue_id, 'parent_changed', { from: current.parentId, to: linked });
  }
  await writeActivity(context, issue_id, 'restored', {});

  const relinked: string[] = [];
  const childEvents: string[] = [];
  if (linked === null) {
    const waiting = await tx
      .select({ id: issue.id })
      .from(issue)
      .where(and(eq(issue.detachedParentId, issue_id), isNull(issue.parentId), eq(issue.projectId, current.projectId)))
      .orderBy(issue.id);
    for (const child of waiting) {
      if (!(await canLink(tx, child.id, current.projectId, issue_id))) continue;
      await tx.update(issue).set({ parentId: issue_id, detachedParentId: null }).where(eq(issue.id, child.id));
      relinked.push(child.id);
      childEvents.push(await writeActivity(context, child.id, 'parent_changed', { from: null, to: issue_id }));
    }
  }

  await changes.issueRows(tx, issue_id);
  if (relinked.length > 0) {
    await changes.upsert(tx, 'issue', relinked);
    await changes.upsert(tx, 'activity_event', childEvents);
  }
  return {};
};

/** `issue.archive` and `issue.unarchive` (offline): a no-op when the issue is that way already. */
async function setArchived(context: MutationContext, issueId: string, archived: boolean): Promise<void> {
  const { tx, actor, permissions, now } = context;
  await lockIssues(tx, [issueId]);
  const current = await permissions.assertCanSeeIssue(tx, actor, issueId);
  await assertProjectNotArchived(tx, current.projectId);
  if ((current.archivedAt !== null) === archived) return;

  await tx
    .update(issue)
    .set({ archivedAt: archived ? now : null })
    .where(eq(issue.id, issueId));
  const eventId = await writeActivity(context, issueId, archived ? 'archived' : 'unarchived', {});
  await changes.upsert(tx, 'issue', issueId);
  await changes.upsert(tx, 'activity_event', eventId);
}

export const issueArchive: MutationHandler<'issue.archive'> = async ({ issue_id }, context) => {
  await setArchived(context, issue_id, true);
  return {};
};

export const issueUnarchive: MutationHandler<'issue.unarchive'> = async ({ issue_id }, context) => {
  await setArchived(context, issue_id, false);
  return {};
};
