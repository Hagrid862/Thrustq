import { NotFoundException } from '@nestjs/common';
import { DOCUMENT_MAX_DEPTH, type DocumentReaction, withReaction } from '@thrustq/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { claimDocumentAttachments } from '../../attachment/claim.js';
import { isAnyUuid, type Transaction } from '../../database/database.js';
import { type DocumentRow, document, documentComment, pageSubscription } from '../../database/schema.js';
import {
  assertPlaceVisible,
  depthOf,
  documentsUnder,
  isUnder,
  lockDocumentTree,
  type Place,
  recordVersion,
} from '../../document/document-rows.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';
import { assertProjectNotArchived } from './checks.js';
import { notifyDocumentMentions, recordPageMentions } from './notify-page.js';
import { deletePageRows, pageRowsOf, upsertPageRows } from './page-rows.js';

// Documents (#710; docs/product/documents.md, sync-protocol.md). Anyone who sees the place of a document (the
// workspace, a team, a project) reads and writes it. One in the trash is not found, as one the person can't see is.
//
// Lock order: the workspace's document tree first (for what changes who is under whom), then the document rows, then
// the rows under them, and the change writer's counter last.

/** Step 5 for a place: nothing of an archived project changes. */
async function assertNotArchived(tx: Transaction, place: Place): Promise<void> {
  if (place.projectId !== null) await assertProjectNotArchived(tx, place.projectId);
}

/** The row of this workspace, locked, deleted or not; the person sees its place. */
async function lockAny({ tx, actor, permissions }: MutationContext, documentId: string): Promise<DocumentRow> {
  const [row] = await tx
    .select()
    .from(document)
    .where(and(eq(document.id, documentId), eq(document.workspaceId, actor.workspaceId)))
    .for('update');
  if (!row) throw new NotFoundException();
  await assertPlaceVisible(tx, permissions, actor, row);
  return row;
}

/** Steps 3 and 5 for a change of a document: visible, not in the trash, its project not archived; the row locked. */
export async function lockDocument(context: MutationContext, documentId: string): Promise<DocumentRow> {
  const row = await lockAny(context, documentId);
  if (row.deletedAt !== null) throw new NotFoundException();
  await assertNotArchived(context.tx, row);
  return row;
}

/** The comments of these documents that are still there. */
async function commentIdsOf(tx: Transaction, documentIds: readonly string[]): Promise<string[]> {
  const rows = await tx
    .select({ id: documentComment.id })
    .from(documentComment)
    .where(and(isAnyUuid(documentComment.documentId, documentIds), isNull(documentComment.deletedAt)))
    .orderBy(documentComment.id);
  return rows.map((row) => row.id);
}

/**
 * A parent for a document at `place` that brings `height` levels with it: a document of the same place
 * (`invalid_parent`), not so deep that the tree would pass `DOCUMENT_MAX_DEPTH`.
 */
async function assertParent(context: MutationContext, parentId: string, place: Place, height: number): Promise<void> {
  const parent = await lockDocument(context, parentId);
  if (parent.teamId !== place.teamId || parent.projectId !== place.projectId) {
    throw new MutationRejection('invalid_parent', 'The parent is in another place');
  }
  if ((await depthOf(context.tx, parentId)) + height > DOCUMENT_MAX_DEPTH) {
    throw new MutationRejection('invalid_parent', `Documents nest ${DOCUMENT_MAX_DEPTH} levels at most`);
  }
}

/** Whether the deleted document and what comes back with it still goes under its parent. */
async function fitsUnder(tx: Transaction, row: DocumentRow, restoredIds: readonly string[]): Promise<boolean> {
  if (row.parentId === null) return true;
  const [parent] = await tx
    .select({ deletedAt: document.deletedAt })
    .from(document)
    .where(eq(document.id, row.parentId));
  if (!parent || parent.deletedAt !== null) return false;
  const restored = new Set(restoredIds);
  const levels = (await documentsUnder(tx, row.id))
    .filter((entry) => restored.has(entry.id))
    .map((entry) => entry.level);
  return (await depthOf(tx, row.parentId)) + 1 + Math.max(0, ...levels) <= DOCUMENT_MAX_DEPTH;
}

/**
 * `document.create` (offline). The place must be visible and not archived; with a parent, the parent's place. An `id`
 * that a document has is `id_conflict`.
 */
export const documentCreate: MutationHandler<'document.create'> = async (args, context) => {
  const { tx, actor, permissions } = context;
  const place = { teamId: args.team_id ?? null, projectId: args.project_id ?? null };
  const parentId = args.parent_id ?? null;
  if (parentId !== null) await lockDocumentTree(tx, actor.workspaceId);
  await assertPlaceVisible(tx, permissions, actor, place);
  await assertNotArchived(tx, place);
  if (parentId !== null) await assertParent(context, parentId, place, 1);

  const [created] = await tx
    .insert(document)
    .values({
      id: args.id,
      workspaceId: actor.workspaceId,
      ...place,
      parentId,
      title: args.title,
      content: args.content ?? '',
      creatorId: actor.userId,
      updatedBy: actor.userId,
    })
    .onConflictDoNothing()
    .returning();
  if (!created) throw new MutationRejection('id_conflict', 'This id is already in use');
  await claimDocumentAttachments(tx, actor, created.id, created.content);
  await recordVersion(context, created);
  const mentions = await notifyDocumentMentions(context, {
    documentId: created.id,
    before: '',
    after: created.content,
  });
  await changes.upsert(tx, 'document', created.id);
  await recordPageMentions(tx, mentions);
  return {};
};

/**
 * `document.set_title` (offline). A title other than `base_title`, the one the person renamed, is
 * `description_conflict`: two renames never replace each other unseen.
 */
export const documentSetTitle: MutationHandler<'document.set_title'> = async (
  { document_id: documentId, title, base_title: baseTitle },
  context,
) => {
  const { tx, actor } = context;
  const row = await lockDocument(context, documentId);
  if (row.title === title) return {};
  if (row.title !== baseTitle) {
    throw new MutationRejection('description_conflict', 'The title changed', { current_version: row.contentVersion });
  }
  await tx.update(document).set({ title, updatedBy: actor.userId }).where(eq(document.id, documentId));
  await recordVersion(context, { ...row, title });
  await changes.upsert(tx, 'document', documentId);
  return {};
};

/**
 * `document.set_content` (offline). As `issue.set_description`: a `base_version` other than `content_version` is
 * `description_conflict` with `details.current_version` and writes nothing, also with the text the document has. The
 * same text on the current version is a no-op.
 */
export const documentSetContent: MutationHandler<'document.set_content'> = async (
  { document_id: documentId, content, base_version: baseVersion, new_version: apart },
  context,
) => {
  const { tx, actor } = context;
  const row = await lockDocument(context, documentId);
  if (baseVersion !== row.contentVersion) {
    throw new MutationRejection('description_conflict', 'The document changed', {
      current_version: row.contentVersion,
    });
  }
  if (content === row.content) return { content_version: row.contentVersion };
  const version = row.contentVersion + 1;
  await tx
    .update(document)
    .set({ content, contentVersion: version, updatedBy: actor.userId })
    .where(eq(document.id, documentId));
  await claimDocumentAttachments(tx, actor, documentId, content);
  await recordVersion(context, { ...row, content }, apart);
  const mentions = await notifyDocumentMentions(context, { documentId, before: row.content, after: content });
  await changes.upsert(tx, 'document', documentId);
  await recordPageMentions(tx, mentions);
  return { content_version: version };
};

/**
 * `document.set_appearance` (offline). The icon and its colour; the last change wins, as for a project. Neither the
 * text nor the title changed, so `updated_at` and `updated_by` stay.
 */
export const documentSetAppearance: MutationHandler<'document.set_appearance'> = async (args, context) => {
  const { tx } = context;
  const row = await lockDocument(context, args.document_id);
  const icon = args.icon === undefined ? row.icon : args.icon;
  const color = args.color === undefined ? row.color : args.color;
  if (icon === row.icon && color === row.color) return {};
  await tx
    .update(document)
    .set({ icon, color, updatedAt: sql`${document.updatedAt}` })
    .where(eq(document.id, row.id));
  await changes.upsert(tx, 'document', row.id);
  return {};
};

/**
 * The reactions after the person's emoji goes on or off, or `null` when that changes nothing. `validation_failed` when
 * there is no room for one more.
 */
export function reactionsAfter(
  reactions: readonly DocumentReaction[],
  userId: string,
  emoji: string,
  reacted: boolean,
): DocumentReaction[] | null {
  const next = withReaction(reactions, userId, emoji, reacted);
  const has = reactions.some((entry) => entry.emoji === emoji && entry.user_id === userId);
  if (next === null && reacted && !has) {
    throw new MutationRejection('validation_failed', 'There are too many reactions');
  }
  return next;
}

/** `document.react` (offline). The person's own emoji on or off; either way twice is a no-op. */
export const documentReact: MutationHandler<'document.react'> = async (
  { document_id: documentId, emoji, reacted },
  context,
) => {
  const { tx, actor } = context;
  const row = await lockDocument(context, documentId);
  const reactions = reactionsAfter(row.reactions, actor.userId, emoji, reacted);
  if (reactions === null) return {};
  await tx
    .update(document)
    .set({ reactions, updatedAt: sql`${document.updatedAt}` })
    .where(eq(document.id, row.id));
  await changes.upsert(tx, 'document', row.id);
  return {};
};

/**
 * `document.move` (online). The document and everything under it go to the place, and the document under the parent.
 * A change of place writes a `delete` under the old one first, so who can't see the new one drops them.
 */
export const documentMove: MutationHandler<'document.move'> = async (args, context) => {
  const { tx, actor, permissions } = context;
  await lockDocumentTree(tx, actor.workspaceId);
  const row = await lockDocument(context, args.document_id);
  const place = { teamId: args.team_id, projectId: args.project_id };
  const parentId = args.parent_id;
  await assertPlaceVisible(tx, permissions, actor, place);
  await assertNotArchived(tx, place);

  const below = await documentsUnder(tx, row.id);
  if (parentId !== null) {
    if (await isUnder(tx, parentId, row.id)) {
      throw new MutationRejection('invalid_parent', 'A document can’t be put under itself');
    }
    const height = 1 + Math.max(0, ...below.filter((entry) => !entry.deleted).map((entry) => entry.level));
    await assertParent(context, parentId, place, height);
  }
  const moved = place.teamId !== row.teamId || place.projectId !== row.projectId;
  if (!moved && parentId === row.parentId) return {};

  if (!moved) {
    await tx.update(document).set({ parentId }).where(eq(document.id, row.id));
    await changes.upsert(tx, 'document', row.id);
    return {};
  }
  // The deleted ones under it go along, so that restoring one finds it beside its parent.
  const ids = [row.id, ...below.map((entry) => entry.id)];
  const before = await tx
    .select()
    .from(document)
    .where(and(isAnyUuid(document.id, ids), isNull(document.deletedAt)))
    .orderBy(document.id)
    .for('update');
  const live = before.map((entry) => entry.id);
  const commentIds = await commentIdsOf(tx, live);
  const comments = commentIds.map((id) => ({ id, documentId: row.id }));
  const pageRows = await pageRowsOf(tx, live);
  // Read before the move, so their scope is the old one.
  await changes.delete(tx, 'document', before);
  if (comments.length > 0) await changes.delete(tx, 'document_comment', comments);
  await deletePageRows(tx, pageRows);
  await tx
    .update(document)
    .set({ ...place, updatedAt: sql`${document.updatedAt}` })
    .where(isAnyUuid(document.id, ids));
  await tx.update(document).set({ parentId }).where(eq(document.id, row.id));
  await changes.upsert(tx, 'document', live);
  await changes.upsert(tx, 'document_comment', commentIds);
  await upsertPageRows(tx, pageRows);
  return {};
};

/**
 * `document.delete` (offline). The document and everything under it go to the trash, where one restore brings them all
 * back. One that is there already is a no-op.
 */
export const documentDelete: MutationHandler<'document.delete'> = async ({ document_id: documentId }, context) => {
  const { tx, actor, now } = context;
  await lockDocumentTree(tx, actor.workspaceId);
  const row = await lockAny(context, documentId);
  if (row.deletedAt !== null) return {};
  await assertNotArchived(tx, row);
  const ids = [
    row.id,
    ...(await documentsUnder(tx, row.id)).filter((entry) => !entry.deleted).map((entry) => entry.id),
  ];
  // Every one locked before its comments are read: a comment written meanwhile waits, or is in the list. One missed
  // would be logged as written and be in no scope.
  await tx
    .select({ id: document.id })
    .from(document)
    .where(isAnyUuid(document.id, ids))
    .orderBy(document.id)
    .for('update');
  const commentIds = await commentIdsOf(tx, ids);
  await tx
    .update(document)
    .set({ deletedAt: now, deletedBy: actor.userId, deletedRootId: row.id, updatedAt: sql`${document.updatedAt}` })
    .where(isAnyUuid(document.id, ids));
  const pageRows = await pageRowsOf(tx, ids);
  // Rows in the trash are recorded as deleted.
  await changes.upsert(tx, 'document', ids);
  await changes.upsert(tx, 'document_comment', commentIds);
  await upsertPageRows(tx, pageRows);
  return {};
};

/**
 * `document.restore` (online). Brings back the document whose deletion this was, with what went with it. When its
 * parent is gone, or moved so deep meanwhile that the tree would pass `DOCUMENT_MAX_DEPTH`, it comes back at the top
 * of its place. One that isn't deleted is a no-op.
 */
export const documentRestore: MutationHandler<'document.restore'> = async ({ document_id: documentId }, context) => {
  const { tx, actor } = context;
  await lockDocumentTree(tx, actor.workspaceId);
  const row = await lockAny(context, documentId);
  if (row.deletedAt === null) return {};
  // What went with another deletion comes back with that one.
  if (row.deletedRootId !== row.id) throw new NotFoundException();
  await assertNotArchived(tx, row);
  const restored = await tx
    .select({ id: document.id })
    .from(document)
    .where(eq(document.deletedRootId, row.id))
    .orderBy(document.id)
    .for('update');
  const ids = restored.map((entry) => entry.id);
  const detach = row.parentId !== null && !(await fitsUnder(tx, row, ids));
  await tx
    .update(document)
    .set({ deletedAt: null, deletedBy: null, deletedRootId: null, updatedAt: sql`${document.updatedAt}` })
    .where(isAnyUuid(document.id, ids));
  if (detach) {
    await tx
      .update(document)
      .set({ parentId: null, updatedAt: sql`${document.updatedAt}` })
      .where(eq(document.id, row.id));
  }
  const commentIds = await commentIdsOf(tx, ids);
  const pageRows = await pageRowsOf(tx, ids);
  await changes.upsert(tx, 'document', ids);
  await changes.upsert(tx, 'document_comment', commentIds);
  await upsertPageRows(tx, pageRows);
  return {};
};

/**
 * `document.subscribe` and `.unsubscribe` (online; #810): the person's one choice for the document, also in an archived
 * project. One that says the same already is a no-op.
 */
async function setSubscribed(context: MutationContext, documentId: string, subscribed: boolean) {
  const { tx, actor } = context;
  const row = await lockAny(context, documentId);
  if (row.deletedAt !== null) throw new NotFoundException();
  const [changed] = await tx
    .insert(pageSubscription)
    .values({ workspaceId: actor.workspaceId, userId: actor.userId, documentId, subscribed })
    .onConflictDoUpdate({
      target: [pageSubscription.userId, pageSubscription.documentId],
      set: { subscribed },
      setWhere: sql`${pageSubscription.subscribed} is distinct from ${subscribed}`,
    })
    .returning({ id: pageSubscription.id });
  if (changed) await changes.upsert(tx, 'page_subscription', changed.id);
  return {};
}

export const documentSubscribe: MutationHandler<'document.subscribe'> = ({ document_id }, context) =>
  setSubscribed(context, document_id, true);

export const documentUnsubscribe: MutationHandler<'document.unsubscribe'> = ({ document_id }, context) =>
  setSubscribed(context, document_id, false);
