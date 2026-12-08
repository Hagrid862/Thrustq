import { Injectable } from '@nestjs/common';
import type { Client } from '../database/database.js';

/**
 * The "invited address" rule of sign-in: an address with a pending, valid email invitation may sign in (D17, D18).
 * Also the injection token. The invitations issue (#96) provides the real implementation in `AuthModule`.
 */
export abstract class InvitedAddress {
  /** True when `email` (trimmed, lowercased) holds a pending invitation that can still be accepted. */
  abstract isInvited(client: Client, email: string): Promise<boolean>;
}

/** Until invitations exist, nobody is invited. */
@Injectable()
export class NoInvitations extends InvitedAddress {
  async isInvited(): Promise<boolean> {
    return false;
  }
}
