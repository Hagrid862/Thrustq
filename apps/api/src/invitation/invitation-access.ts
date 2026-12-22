import { and, eq, gt, isNull, type SQL, sql } from 'drizzle-orm';
import type { Transaction } from '../database/database.js';
import { invitation, user } from '../database/schema.js';

// An invitation holds only while its sender is a current owner (`permission/invitation-sender.ts`), and a removal takes
// back what was addressed to the person in that scope (data-model.md, "invitation").

/** The invitations `userId` sent (the last resend counts). */
export const sentBy = (userId: string): SQL => eq(invitation.invitedById, userId);

/** The email invitations to the address of `userId`. A link invitation has no address. */
export const sentTo = (userId: string): SQL =>
  sql`${invitation.email} = (select ${user.email} from ${user} where ${user.id} = ${userId})`;

const lockKey = (workspaceId: string) => `invitation_access:${workspaceId}`;

/*
 * One advisory lock per workspace, so that a removal or a demotion never runs alongside an invitation being sent or
 * accepted. Take it first in the transaction, before any row lock: then it can't be part of a deadlock.
 */

/** For sending and accepting invitations: they run alongside each other. */
export async function lockForInvitationUse(tx: Transaction, workspaceId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock_shared(hashtextextended(${lockKey(workspaceId)}, 0))`);
}

/** For a removal or a demotion, which revokes invitations: it runs alone. */
export async function lockForInvitationRevocation(tx: Transaction, workspaceId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lockKey(workspaceId)}, 0))`);
}

/** Revokes the pending invitations of the workspace that match. Call after `lockForInvitationRevocation`. */
export async function revokeInvitations(tx: Transaction, workspaceId: string, which: SQL): Promise<void> {
  await tx
    .update(invitation)
    .set({ revokedAt: sql`now()` })
    .where(
      and(
        eq(invitation.workspaceId, workspaceId),
        isNull(invitation.acceptedAt),
        isNull(invitation.revokedAt),
        gt(invitation.expiresAt, sql`now()`),
        which,
      ),
    );
}
