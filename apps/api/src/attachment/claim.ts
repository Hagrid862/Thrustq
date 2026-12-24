import { attachmentIdsIn } from '@thrustq/shared';
import { and, eq, isNull } from 'drizzle-orm';
import { isAnyUuid, type Transaction } from '../database/database.js';
import { attachment } from '../database/schema.js';
import type { Actor } from '../permission/permission.service.js';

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
