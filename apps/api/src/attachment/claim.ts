import { attachmentIdsIn, attachmentPath } from '@thrustq/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { isAnyUuid, type Transaction } from '../database/database.js';
import { attachment } from '../database/schema.js';
import { findVisibleDocument } from '../document/document-rows.js';
import type { Actor, PermissionService } from '../permission/permission.service.js';

/**
 * Gives a new issue the files its description links to that were uploaded before it existed (#701). Only the actor's
 * own files without an issue, of this workspace: a link to someone else's file, or to a file of another issue, moves
 * nothing, so writing a link never gives anyone access to a file.
 */
export async function claimAttachments(
  tx: Transaction,
  actor: Actor,
  issueId: string,
  description: string,
): Promise<void> {
  const ids = attachmentIdsIn(description);
  if (ids.length === 0) return;
  await tx
    .update(attachment)
    .set({ issueId })
    .where(and(isAnyUuid(attachment.id, ids), ownUnclaimed(actor)));
}

/** A file a new issue gets a copy of: the id its description links to, and the file whose bytes it names. */
export type AttachmentCopy = { readonly id: string; readonly source_id: string };

/**
 * The files of a duplicate (#776): the copy's description links to new ids, and each of them gets a row of its own that
 * names the source's bytes, so it stays when the original goes. Only of files the actor may read: one of an issue or a
 * document they see, or their own upload that is on neither. The link of any other goes back to the source's id in `description`, and
 * gives nobody anything they didn't have. `insert` writes the rows, once the issue they are on is there.
 */
export async function planCopies(
  tx: Transaction,
  permissions: PermissionService,
  actor: Actor,
  description: string,
  copies: readonly AttachmentCopy[],
): Promise<{ description: string; insert: (issueId: string) => Promise<void> }> {
  const linked = new Set(attachmentIdsIn(description));
  const wanted = copies.filter((copy) => linked.has(copy.id.toLowerCase()));
  const found =
    wanted.length === 0
      ? []
      : await tx
          .select()
          .from(attachment)
          .where(
            and(
              isAnyUuid(
                attachment.id,
                wanted.map((copy) => copy.source_id),
              ),
              eq(attachment.workspaceId, actor.workspaceId),
            ),
          )
          // A source deleted meanwhile waits for the copy, which then keeps the bytes.
          .for('share');
  const sources = new Map<string, (typeof found)[number]>();
  for (const row of found) {
    let may: boolean;
    if (row.issueId !== null) may = await permissions.canSeeIssue(tx, actor, row.issueId);
    else if (row.documentId !== null)
      may = (await findVisibleDocument(tx, permissions, actor, row.documentId)) !== null;
    else may = row.uploaderId === actor.userId;
    if (may) sources.set(row.id, row);
  }
  let text = description;
  for (const copy of wanted) {
    if (!sources.has(copy.source_id.toLowerCase())) {
      text = text.replace(new RegExp(attachmentPath(copy.id), 'gi'), attachmentPath(copy.source_id));
    }
  }
  return {
    description: text,
    insert: async (issueId) => {
      const rows = wanted.flatMap((copy) => {
        const source = sources.get(copy.source_id.toLowerCase());
        if (!source) return [];
        const { name, contentType, size, storage } = source;
        const blobId = source.blobId ?? source.id;
        const uploaderId = actor.userId;
        return [
          {
            id: copy.id,
            workspaceId: actor.workspaceId,
            issueId,
            uploaderId,
            name,
            contentType,
            size,
            storage,
            blobId,
          },
        ];
      });
      // An id that is taken already stays what it was.
      if (rows.length > 0) await tx.insert(attachment).values(rows).onConflictDoNothing();
    },
  };
}

/** The same for a document (#710): the files its text links to that the person uploaded into the workspace. */
export async function claimDocumentAttachments(
  tx: Transaction,
  actor: Actor,
  documentId: string,
  content: string,
): Promise<void> {
  const ids = attachmentIdsIn(content);
  if (ids.length === 0) return;
  await tx
    .update(attachment)
    .set({ documentId })
    .where(and(isAnyUuid(attachment.id, ids), ownUnclaimed(actor)));
}

/** The actor's own files of this workspace that are on no issue and no document. */
const ownUnclaimed = (actor: Actor) =>
  and(
    eq(attachment.workspaceId, actor.workspaceId),
    eq(attachment.uploaderId, actor.userId),
    isNull(attachment.issueId),
    isNull(attachment.documentId),
  );
