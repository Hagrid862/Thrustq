import { NotFoundException } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import type { Transaction } from '../../database/database.js';
import { type DocumentCommentRow, documentComment } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { type MutationContext, type MutationHandler, MutationRejection } from '../mutation.js';
import { lockDocument, reactionsAfter } from './document.js';
import {
  createPageNotifications,
  notifyDocumentMentions,
  recordPageMentions,
  recordPageNotifications,
} from './notify-page.js';

// Comments on documents (#710): threads one level deep, like the ones on issues. Only the author edits or deletes; a
// delete wins over a later edit and leaves an empty tombstone, which no pull gets. Each handler locks the document
// first, so changes to one document's comments run one after the other and never beside its move or deletion.

async function findRow(tx: Transaction, commentId: string): Promise<DocumentCommentRow | undefined> {
  const [row] = await tx.select().from(documentComment).where(eq(documentComment.id, commentId));
  return row;
}

/** The comment a mutation names, on a document the person sees (`not_found`), with that document locked. */
async function locate(context: MutationContext, commentId: string): Promise<DocumentCommentRow> {
  const first = await findRow(context.tx, commentId);
  if (!first) throw new NotFoundException();
  await lockDocument(context, first.documentId);
  // Read again under the lock.
  const row = await findRow(context.tx, commentId);
  if (!row) throw new NotFoundException();
  return row;
}

const deleted = () => new MutationRejection('comment_deleted', 'The comment was deleted');

/**
 * `document_comment.create` (offline). With `parent_id` a reply: the parent is a first comment of this document
 * (`not_found`, or `comment_deleted`; a reply as the parent is `invalid_parent`).
 */
export const documentCommentCreate: MutationHandler<'document_comment.create'> = async (
  { id, document_id: documentId, body, parent_id: parentId = null },
  context,
) => {
  const { tx, actor } = context;
  await lockDocument(context, documentId);
  if (parentId !== null) {
    const parent = await findRow(tx, parentId);
    if (parent?.documentId !== documentId) throw new NotFoundException();
    if (parent.deletedAt !== null) throw deleted();
    if (parent.parentId !== null) throw new MutationRejection('invalid_parent', 'A reply can’t be replied to');
  }
  const [created] = await tx
    .insert(documentComment)
    .values({ id, documentId, workspaceId: actor.workspaceId, parentId, authorId: actor.userId, body })
    .onConflictDoNothing()
    .returning({ id: documentComment.id });
  if (!created) throw new MutationRejection('id_conflict', 'This id is already in use');
  const mentions = await notifyDocumentMentions(context, { documentId, before: '', after: body, commentId: id });
  const commented = await createPageNotifications(context, {
    subject: { documentId },
    type: 'commented',
    commentId: id,
    data: parentId === null ? {} : { parent_id: parentId },
    except: mentions.mentioned,
  });
  await changes.upsert(tx, 'document_comment', id);
  await recordPageNotifications(tx, commented);
  await recordPageMentions(tx, mentions);
  return {};
};

/** `document_comment.edit` (offline). Author only. The same text is a no-op. */
export const documentCommentEdit: MutationHandler<'document_comment.edit'> = async (
  { document_comment_id: commentId, body },
  context,
) => {
  const { tx, actor } = context;
  const row = await locate(context, commentId);
  if (row.authorId !== actor.userId) throw new MutationRejection('forbidden', 'Only the author can edit a comment');
  if (row.deletedAt !== null) throw deleted();
  if (row.body === body) return {};
  // The database's time, as its creation has: the webhooks tell an edit from a reaction by it.
  await tx.update(documentComment).set({ body, editedAt: sql`now()` }).where(eq(documentComment.id, commentId));
  const mentions = await notifyDocumentMentions(context, {
    documentId: row.documentId,
    before: row.body,
    after: body,
    commentId,
  });
  await changes.upsert(tx, 'document_comment', commentId);
  await recordPageMentions(tx, mentions);
  return {};
};

/** `document_comment.delete` (offline). Author only; the replies stay. Deleting it twice is a no-op. */
export const documentCommentDelete: MutationHandler<'document_comment.delete'> = async (
  { document_comment_id: commentId },
  context,
) => {
  const { tx, actor, now } = context;
  const row = await locate(context, commentId);
  if (row.authorId !== actor.userId) throw new MutationRejection('forbidden', 'Only the author can delete a comment');
  if (row.deletedAt !== null) return {};
  await tx
    .update(documentComment)
    .set({ body: '', reactions: [], resolvedAt: null, resolvedBy: null, deletedAt: now })
    .where(eq(documentComment.id, commentId));
  // A tombstone is recorded as deleted.
  await changes.upsert(tx, 'document_comment', commentId);
  return {};
};

/** `document_comment.set_resolved` (offline). Anyone who sees the document, on the first comment of a thread. */
export const documentCommentSetResolved: MutationHandler<'document_comment.set_resolved'> = async (
  { document_comment_id: commentId, resolved },
  context,
) => {
  const { tx, actor, now } = context;
  const row = await locate(context, commentId);
  if (row.deletedAt !== null) throw deleted();
  if (row.parentId !== null) {
    throw new MutationRejection('invalid_parent', 'Only the first comment of a thread can be resolved');
  }
  if ((row.resolvedAt !== null) === resolved) return {};
  await tx
    .update(documentComment)
    .set({ resolvedAt: resolved ? now : null, resolvedBy: resolved ? actor.userId : null })
    .where(eq(documentComment.id, commentId));
  await changes.upsert(tx, 'document_comment', commentId);
  return {};
};

/** `document_comment.react` (offline). The person's own emoji on or off; either way twice is a no-op. */
export const documentCommentReact: MutationHandler<'document_comment.react'> = async (
  { document_comment_id: commentId, emoji, reacted },
  context,
) => {
  const { tx, actor } = context;
  const row = await locate(context, commentId);
  if (row.deletedAt !== null) {
    if (reacted) throw deleted();
    return {};
  }
  const reactions = reactionsAfter(row.reactions, actor.userId, emoji, reacted);
  if (reactions === null) return {};
  await tx.update(documentComment).set({ reactions }).where(eq(documentComment.id, commentId));
  await changes.upsert(tx, 'document_comment', commentId);
  return {};
};
