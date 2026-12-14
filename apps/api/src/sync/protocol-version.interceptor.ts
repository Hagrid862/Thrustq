import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  SYNC_PROTOCOL_VERSION,
  syncProtocolVersionProbeSchema,
  type upgradeRequiredResponseSchema,
} from '@thrustq/shared';
import type { Request } from 'express';
import { type Observable, of } from 'rxjs';
import type { z } from 'zod';
import { toApiIssues, ValidationException } from '../common/errors.js';

/** The oldest protocol version this server still answers. Older clients get `upgrade_required`. */
export const MIN_SYNC_PROTOCOL_VERSION = 1;

/**
 * Checks 2 and 3 of "Every request" (sync-protocol.md) on a sync endpoint. It runs after the guard (check 1) and
 * before the validation pipe (check 4), because an old client's body may not match the current schema: it reads only
 * `protocol_version`. No integer is `400 validation_failed`; older than supported answers `upgrade_required` without
 * running the route; newer than this server is `503`, so the client retries until a new server answers.
 */
@Injectable()
export class ProtocolVersionInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const { body } = context.switchToHttp().getRequest<Request>();
    const probe = syncProtocolVersionProbeSchema.safeParse(body);
    if (!probe.success) throw new ValidationException(toApiIssues(probe.error.issues));
    const version = probe.data.protocol_version;
    if (version < MIN_SYNC_PROTOCOL_VERSION) {
      const answer: z.infer<typeof upgradeRequiredResponseSchema> = {
        type: 'upgrade_required',
        min_protocol_version: MIN_SYNC_PROTOCOL_VERSION,
      };
      return of(answer);
    }
    if (version > SYNC_PROTOCOL_VERSION) throw new ServiceUnavailableException('Try again in a moment');
    return next.handle();
  }
}
