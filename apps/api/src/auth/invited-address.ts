import type { Client } from '../database/database.js';

/**
 * The "invited" rules of sign-in (D17, D18). Also the injection token: `InvitationModule` provides the real
 * implementation, from the `invitation` table.
 */
export abstract class InvitedAddress {
  /** True when `email` (trimmed, lowercased) holds a pending email invitation that can still be accepted. */
  abstract isInvited(client: Client, email: string): Promise<boolean>;

  /** The id of the pending link invitation `token` belongs to, or null for a token that is unknown, used, revoked or expired. */
  abstract findLinkInvitation(client: Client, token: string): Promise<string | null>;

  /** True when that link invitation can still be accepted. A sign-in's confirmation asks again, as time passes. */
  abstract isLinkInvitationPending(client: Client, invitationId: string): Promise<boolean>;
}
