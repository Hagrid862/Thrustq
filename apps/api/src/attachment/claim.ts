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
    .where(
      and(
        isAnyUuid(attachment.id, ids),
        eq(attachment.workspaceId, actor.workspaceId),
        eq(attachment.uploaderId, actor.userId),
        isNull(attachment.issueId),
      ),
    );
}
