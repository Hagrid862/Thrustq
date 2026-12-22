import { Injectable } from '@nestjs/common';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { InvitedAddress } from '../auth/invited-address.js';
import type { Client } from '../database/database.js';
import { invitation } from '../database/schema.js';
import { sentByCurrentOwner } from '../permission/invitation-sender.js';
import { hashInvitationToken } from './invitation-token.js';

/**
 * An invitation that can still be accepted: not accepted, not revoked, not expired by the database clock, and sent by
 * someone who is still an owner.
 */
const pending = [
  isNull(invitation.acceptedAt),
  isNull(invitation.revokedAt),
  gt(invitation.expiresAt, sql`now()`),
  sentByCurrentOwner,
];

/** The invitation rules of sign-in (D18), read from the `invitation` table. */
@Injectable()
export class InvitationEligibility extends InvitedAddress {
  async isInvited(client: Client, email: string): Promise<boolean> {
    // Whether the worker has made the token yet doesn't matter: the address is invited from the moment it is created.
    const [row] = await client
      .select({ id: invitation.id })
      .from(invitation)
      .where(and(eq(invitation.kind, 'email'), eq(invitation.email, email), ...pending))
      .limit(1);
    return row !== undefined;
  }

  async findLinkInvitation(client: Client, token: string): Promise<string | null> {
    const [row] = await client
      .select({ id: invitation.id })
      .from(invitation)
      .where(and(eq(invitation.kind, 'link'), eq(invitation.tokenHash, hashInvitationToken(token)), ...pending));
    return row?.id ?? null;
  }

  async isLinkInvitationPending(client: Client, invitationId: string): Promise<boolean> {
    const [row] = await client
      .select({ id: invitation.id })
      .from(invitation)
      .where(and(eq(invitation.id, invitationId), eq(invitation.kind, 'link'), ...pending));
    return row !== undefined;
  }
}
