import { and, eq, exists, ne, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { isAnyUuid, type Transaction } from '../../database/database.js';
import { issue, issueLabel, label } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';
import { lockTemplatesWith, replaceTemplateLabel } from './issue-template.js';

// The workspace's labels and their groups (docs/product/labels.md). A group is a label with `is_group`: it holds labels,
// is never on an issue, and an issue has at most one label of it.
//
// Lock order: the issue rows, then a label, then its group, then the change writer's counter. Whoever puts a label on an
// issue takes `for share` of the label and its group; whoever changes where a label is, or removes it, takes `for update`.

/** Rows of one insert: a statement takes 65535 parameters at most. */
const INSERT_ROWS = 10_000;

const nameTaken = () => new MutationRejection('label_name_taken', 'A label with this name exists');
const invalidLabel = (message: string) => new MutationRejection('invalid_label', message);
const notFound = () => new MutationRejection('not_found', 'Not found');

export type LabelRow = typeof label.$inferSelect;

/** The label, locked, or `null` when the actor's workspace has none with this id. */
export async function lockLabel(
  { tx, actor }: Pick<MutationContext, 'tx' | 'actor'>,
  labelId: string,
  strength: 'share' | 'update',
): Promise<LabelRow | null> {
  const [found] = await tx
    .select()
    .from(label)
    .where(and(eq(label.id, labelId), eq(label.workspaceId, actor.workspaceId)))
    .for(strength);
  return found ?? null;
}

/** The group a label is put into: found in the workspace (`not_found`) and really a group (`invalid_label`). */
async function lockGroup(
  context: Pick<MutationContext, 'tx' | 'actor'>,
  groupId: string,
  strength: 'share' | 'update',
): Promise<LabelRow> {
  const group = await lockLabel(context, groupId, strength);
  if (!group) throw notFound();
  if (!group.isGroup) throw invalidLabel('Only a group can hold labels');
  return group;
}

/** Whether another label of the workspace has this name, ignoring case. The unique index is the last word. */
async function isNameTaken(tx: Transaction, workspaceId: string, name: string, exceptId: string): Promise<boolean> {
  const [other] = await tx
    .select({ id: label.id })
    .from(label)
    .where(and(eq(label.workspaceId, workspaceId), sql`lower(${label.name}) = lower(${name})`, ne(label.id, exceptId)));
  return other !== undefined;
}

/**
 * `label.create` (data-model.md, "Named mutations"; online). Any current member may create one (D22): the push already
 * checked the membership. Labels are workspace-wide (D14).
 *
 * A name that is used already in the workspace, ignoring case, is `label_name_taken` and the label that has it stays
 * as it is: the dialog shows the rejection inline. The unique index on `(workspace_id, lower(name))` decides, so two
 * people creating the same label at once get one label and one rejection: the insert of the second waits for the first
 * to commit, then finds the conflict. `id_conflict` for an `id` that is in use, checked first.
 *
 * Adds no Activity: a label belongs to no issue.
 */
export const labelCreate: MutationHandler<'label.create'> = async (
  { id, name, color, description = '', parent_id = null, is_group = false },
  context,
) => {
  const { tx, actor, permissions } = context;
  if (parent_id !== null) await lockGroup(context, parent_id, 'share');
  await permissions.assertNotGuest(tx, actor);
  const [taken] = await tx.select({ id: label.id }).from(label).where(eq(label.id, id));
  if (taken) throw new MutationRejection('id_conflict', 'This id is already in use');

  // No conflict target: the primary key and the name's index both count. A create that commits between the check
  // above and this insert is told apart below.
  const created = await tx
    .insert(label)
    .values({
      id,
      workspaceId: actor.workspaceId,
      name,
      color,
      description,
      parentId: parent_id,
      isGroup: is_group,
    })
    .onConflictDoNothing()
    .returning({ id: label.id });
  if (created.length === 0) {
    const [sameId] = await tx.select({ id: label.id }).from(label).where(eq(label.id, id));
    if (sameId) throw new MutationRejection('id_conflict', 'This id is already in use');
    throw nameTaken();
  }

  await changes.upsert(tx, 'label', id);
  return {};
};

/** Whether some issue has this label and also another label of the group. */
async function wouldHaveTwo(tx: Transaction, labelId: string, groupId: string): Promise<boolean> {
  const mine = alias(issueLabel, 'mine');
  const theirs = alias(issueLabel, 'theirs');
  const other = alias(label, 'other');
  const [found] = await tx
    .select({ id: mine.id })
    .from(mine)
    .where(
      and(
        eq(mine.labelId, labelId),
        exists(
          tx
            .select({ one: sql`1` })
            .from(theirs)
            .innerJoin(other, eq(other.id, theirs.labelId))
            .where(and(eq(theirs.issueId, mine.issueId), eq(other.parentId, groupId), ne(other.id, labelId))),
        ),
      ),
    )
    .limit(1);
  return found !== undefined;
}

/**
 * `label.update` (online, any member but a guest): name, color, description and the group. A key left out keeps its value; nothing
 * that changes is a no-op. Moving a label into a group is refused while some issue would then have two labels of it.
 */
export const labelUpdate: MutationHandler<'label.update'> = async (
  { label_id, name, color, description, parent_id },
  context,
) => {
  const { tx, actor } = context;
  // The label first, then the group: the order an add takes them in.
  const current = await lockLabel(context, label_id, 'update');
  if (!current) throw notFound();
  const group = parent_id ? await lockGroup(context, parent_id, 'update') : null;
  await context.permissions.assertNotGuest(tx, actor);

  const changed: Partial<typeof label.$inferInsert> = {};
  if (name !== undefined && name !== current.name) {
    if (await isNameTaken(tx, actor.workspaceId, name, label_id)) throw nameTaken();
    changed.name = name;
  }
  if (color !== undefined && color !== current.color) changed.color = color;
  if (description !== undefined && description !== current.description) changed.description = description;
  if (parent_id !== undefined && parent_id !== current.parentId) {
    if (group) {
      if (current.isGroup) throw invalidLabel('A group is in no group');
      if (await wouldHaveTwo(tx, label_id, group.id)) {
        throw invalidLabel('Some issues, hidden or deleted ones too, already have a label of that group');
      }
    }
    changed.parentId = parent_id;
  }
  if (Object.keys(changed).length === 0) return {};

  try {
    await tx.update(label).set(changed).where(eq(label.id, label_id));
  } catch (error) {
    // Someone took the name since the check above: the index decides, as for a create.
    if ((error as { cause?: { code?: string } }).cause?.code === '23505') throw nameTaken();
    throw error;
  }
  await changes.upsert(tx, 'label', label_id);
  return {};
};

/**
 * Locks every issue that has the label, in id order, before the label itself: the order an add takes. An issue that
 * gets the label after this read is waited out by the label's lock and then read again with the links.
 */
async function lockIssuesWith(tx: Transaction, labelId: string): Promise<void> {
  await tx
    .select({ id: issue.id })
    .from(issue)
    .where(
      exists(
        tx
          .select({ one: sql`1` })
          .from(issueLabel)
          .where(and(eq(issueLabel.issueId, issue.id), eq(issueLabel.labelId, labelId))),
      ),
    )
    .orderBy(issue.id)
    .for('update');
}

/** The label of a change for admins: it exists here (`not_found`), then the person is one, or an owner (`forbidden`). */
async function assertAdminOf({ tx, actor, permissions }: MutationContext, ...labelIds: string[]): Promise<void> {
  const found = await tx
    .select({ id: label.id })
    .from(label)
    .where(and(eq(label.workspaceId, actor.workspaceId), isAnyUuid(label.id, labelIds)));
  if (found.length !== new Set(labelIds).size) throw notFound();
  await permissions.assertAdmin(tx, actor);
}

/**
 * `label.delete` (online, owners): the label comes off every issue and is gone. The labels of a deleted group stay, in
 * no group. No Activity on the issues: it is a change of the workspace's labels, not something done to one issue.
 */
export const labelDelete: MutationHandler<'label.delete'> = async ({ label_id }, context) => {
  const { tx } = context;
  await assertAdminOf(context, label_id);
  await lockIssuesWith(tx, label_id);
  await lockTemplatesWith(context, label_id);
  // Children before their group, the order an add takes the two in.
  await tx.select({ id: label.id }).from(label).where(eq(label.parentId, label_id)).orderBy(label.id).for('update');
  if (!(await lockLabel(context, label_id, 'update'))) throw notFound();

  const links = await tx.delete(issueLabel).where(eq(issueLabel.labelId, label_id)).returning();
  // Read again now the group is locked: a label put into it meanwhile is committed, and none can follow. Left to the
  // foreign key, it would leave the group with no change written.
  const freed = await tx
    .update(label)
    .set({ parentId: null })
    .where(eq(label.parentId, label_id))
    .returning({ id: label.id });
  await replaceTemplateLabel(context, label_id, null);
  const removed = await tx.delete(label).where(eq(label.id, label_id)).returning();

  if (links.length > 0) await changes.delete(tx, 'issue_label', links);
  await changes.delete(tx, 'label', removed);
  await changes.upsert(
    tx,
    'label',
    freed.map((child) => child.id),
  );
  return {};
};

/**
 * `label.merge` (online, owners): every issue with `label_id` gets `into_label_id` instead, and `label_id` is gone. An
 * issue that has it already, or another label of its group, keeps what it has. No Activity, as for a delete.
 */
export const labelMerge: MutationHandler<'label.merge'> = async ({ label_id, into_label_id }, context) => {
  const { tx } = context;
  await assertAdminOf(context, label_id, into_label_id);
  if (label_id === into_label_id) throw invalidLabel('A label can’t be merged into itself');
  await lockIssuesWith(tx, label_id);
  await lockTemplatesWith(context, label_id);
  // Both in id order, so two merges of the same pair can't wait for each other.
  const locked = new Map<string, LabelRow>();
  for (const id of [label_id, into_label_id].sort()) {
    const row = await lockLabel(context, id, 'update');
    if (row) locked.set(id, row);
  }
  const source = locked.get(label_id);
  const target = locked.get(into_label_id);
  if (!source || !target) throw notFound();
  if (source.isGroup || target.isGroup) throw invalidLabel('A group can’t be merged');
  // `update`, not `share`: an add of another label of the group waits, so no issue ends up with two of it.
  if (target.parentId) await lockGroup(context, target.parentId, 'update');

  const links = await tx.delete(issueLabel).where(eq(issueLabel.labelId, label_id)).returning();
  const issueIds = links.map((link) => link.issueId);
  const keeps = new Set<string>();
  if (issueIds.length > 0) {
    const sameSlot = target.parentId
      ? sql`(${label.id} = ${into_label_id} or ${label.parentId} = ${target.parentId})`
      : eq(label.id, into_label_id);
    const rows = await tx
      .select({ issueId: issueLabel.issueId })
      .from(issueLabel)
      .innerJoin(label, eq(label.id, issueLabel.labelId))
      .where(and(isAnyUuid(issueLabel.issueId, issueIds), sameSlot));
    for (const row of rows) keeps.add(row.issueId);
  }
  const gets = issueIds.filter((id) => !keeps.has(id)).sort();
  const added: string[] = [];
  for (let start = 0; start < gets.length; start += INSERT_ROWS) {
    const rows = await tx
      .insert(issueLabel)
      .values(gets.slice(start, start + INSERT_ROWS).map((issueId) => ({ issueId, labelId: into_label_id })))
      .returning({ id: issueLabel.id });
    added.push(...rows.map((row) => row.id));
  }
  await replaceTemplateLabel(context, label_id, target);
  const removed = await tx.delete(label).where(eq(label.id, label_id)).returning();

  if (links.length > 0) await changes.delete(tx, 'issue_label', links);
  await changes.delete(tx, 'label', removed);
  await changes.upsert(tx, 'issue_label', added);
  return {};
};
