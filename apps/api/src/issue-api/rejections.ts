import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { MutationResultEntry } from '@thrustq/shared';
import { DescriptionConflictException, ValidationException } from '../common/errors.js';

type Rejected = Extract<MutationResultEntry, { status: 'rejected' }>;

/**
 * A rejected mutation as the API's error (sync-protocol.md, "Rejection codes"): not found is 404 (a thing the caller
 * can't see answers like one that doesn't exist), `forbidden` 403, bad arguments 400 with the issues, and every other
 * rule of the data, such as a description that moved on or an assignee who can't see the project, 409.
 */
export function rejectionToError(rejection: Rejected): Error {
  switch (rejection.code) {
    case 'not_found':
      return new NotFoundException();
    case 'forbidden':
      return new ForbiddenException(rejection.message);
    case 'validation_failed':
      return new ValidationException(rejection.details?.issues ?? []);
    case 'description_conflict':
      return new DescriptionConflictException(rejection.details?.current_version ?? 0);
    default:
      return new ConflictException(rejection.message);
  }
}
