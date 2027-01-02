import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { MutationHandlers, MutationName, RejectionCode } from '@thrustq/shared';
import type { Transaction } from '../database/database.js';
import type { Actor, PermissionService } from '../permission/permission.service.js';

/** What a handler gets besides its arguments. Everything it writes goes through `tx`. */
export interface MutationContext {
  /** The mutation's own transaction (a savepoint of it): rolled back if the handler throws. */
  readonly tx: Transaction;
  /** The person, in the push's workspace. Their current membership is already checked in `tx`. */
  readonly actor: Actor;
  readonly permissions: PermissionService;
  /** When the push is handled, from the injected `Clock`: one instant for every mutation of the push. */
  readonly now: Date;
  /** When the person made a pushed change (the time in its `mutation_id`), never later than `now`. Unset: `now`. */
  readonly madeAt?: Date;
  /** Made straight through the issue API (REST, MCP), not queued by a client that may have been offline. */
  readonly direct?: boolean;
  /** The device that pushed it (`client_id` of the request). Saves of one device fold into one document version. */
  readonly clientId?: string;
  /**
   * Made by the server itself: for an integration's delivery, on a schedule, or by an import from another system. Unset:
   * a person asked for it. An import tells nobody, marks nothing as new and adds nothing to the running cycle.
   */
  readonly origin?: 'integration' | 'schedule' | 'import';
  /**
   * A change brought over from GitHub (docs/architecture/github-app.md). Its Activity says so, and its text mentions
   * and references nobody: names and keys written there are GitHub's. `actor` is the connected member who made it, or
   * the person who set the integration up standing in for someone else (`standIn`), who is then told like anyone else.
   * `author` is that someone's GitHub login, for a comment that names them.
   */
  readonly external?: {
    readonly via: 'github';
    readonly standIn: boolean;
    readonly author?: string | null;
    /** The row written is the integration's copy of what a side there wrote: it may change it whoever its author is. */
    readonly copy?: boolean;
  };
}

/** The handler of one mutation: its arguments are already validated by the registry's schema. */
export type MutationHandler<N extends MutationName> = MutationHandlers<MutationContext>[N];

export interface RejectionDetails {
  readonly issues?: { path: (string | number)[]; message: string }[];
  readonly current_version?: number;
}

/**
 * Thrown by a handler to reject its mutation with a code of the spec (sync-protocol.md, "Rejection codes"). Its writes
 * roll back and the rejection is stored, so a retry gets the same answer. A handler may also let `NotFoundException`
 * (`not_found`) and `ForbiddenException` (`forbidden`) from `PermissionService` through.
 */
export class MutationRejection extends Error {
  constructor(
    readonly code: RejectionCode,
    message: string,
    readonly details?: RejectionDetails,
  ) {
    super(message);
    this.name = 'MutationRejection';
  }
}

/** The rejection an error stands for, or null for an unexpected failure (a bug, a lost connection, a deadlock). */
export function toRejection(error: unknown): MutationRejection | null {
  if (error instanceof MutationRejection) return error;
  if (error instanceof NotFoundException) return new MutationRejection('not_found', 'Not found');
  if (error instanceof ForbiddenException) return new MutationRejection('forbidden', error.message);
  return null;
}
