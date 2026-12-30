import {
  BadRequestException,
  type CanActivate,
  type ExecutionContext,
  Injectable,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { SYNC_LIMITS } from '@thrustq/shared';
import type { Request } from 'express';

/**
 * Reads the JSON body of a sync route. `configureApp` leaves these bodies alone, so nothing of one is read or parsed
 * before the guards ahead of this one have let the caller in. Runs after `ActorGuard` and `SyncUserGuard`.
 */
@Injectable()
export class SyncBodyGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    if (!request.is('application/json')) return true;
    const encoding = request.headers['content-encoding'];
    if (encoding !== undefined && encoding !== 'identity') {
      throw new UnsupportedMediaTypeException('Send the body uncompressed');
    }
    request.body = await read(request, SYNC_LIMITS.requestBytes);
    return true;
  }
}

async function read(request: Request, limit: number): Promise<unknown> {
  if (Number(request.headers['content-length'] ?? 0) > limit) throw new PayloadTooLargeException();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    // Not destroyed on the way out: the connection has still to carry the answer.
    for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > limit) throw new PayloadTooLargeException();
      chunks.push(chunk);
    }
  } catch (error) {
    if (error instanceof PayloadTooLargeException) throw error;
    // The client went away in the middle: its doing, not a failure of the server to report.
    throw new BadRequestException('The body did not arrive');
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new BadRequestException('The body is not JSON');
  }
}
