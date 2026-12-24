import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Request } from 'express';
import { ApiTokenService } from '../auth/api-token.service.js';
import { clientIp, ipRateLimitSubject } from '../common/client-ip.js';
import { RateLimitedException } from '../common/errors.js';
import { CONFIG, type Config } from '../config/config.js';
import { type RateLimit, RateLimiter } from '../rate-limit/rate-limiter.js';
import type { RequestUser } from './actor-resolver.js';

/**
 * Failed token lookups per client IP: guessing is slow for a 256-bit secret, this is about the load a broken script
 * with a revoked token puts on the database. Only failures count, so a working client is never slowed down.
 */
export const API_TOKEN_FAILURE_IP_LIMIT: RateLimit = { name: 'api_token_failure:ip', limit: 30, windowSeconds: 300 };
/** Failed lookups of one and the same presented value, from any address. */
export const API_TOKEN_FAILURE_TOKEN_LIMIT: RateLimit = {
  name: 'api_token_failure:token',
  limit: 10,
  windowSeconds: 300,
};

/**
 * The value of `Authorization: Bearer <value>`: a string (empty when the header has no value) for a bearer header,
 * `undefined` for no `Authorization` header or another scheme.
 */
export function bearerOf(request: Pick<Request, 'headers'>): string | undefined {
  const header = request.headers.authorization;
  if (typeof header !== 'string' || !/^bearer(\s|$)/i.test(header)) return undefined;
  return header.slice('bearer'.length).trim();
}

/**
 * The person of an API token (the guard calls this only for a route that opted in). Null for a malformed, unknown, revoked or expired token alike (and for a bearer value
 * that is not a `tq_pat_` token at all), so the `401` never says which. Every such failure counts against the client's IP and against the presented value; over either limit the
 * answer is `429` (with `Retry-After`) instead of `401`. A valid token is never refused for its IP's failures.
 */
@Injectable()
export class TokenActorResolver {
  private readonly logger = new Logger(TokenActorResolver.name);

  constructor(
    private readonly tokens: ApiTokenService,
    private readonly rateLimiter: RateLimiter,
    @Inject(CONFIG) private readonly config: Pick<Config, 'TRUSTED_PROXY_HOPS'>,
  ) {}

  async resolve(request: Request): Promise<RequestUser | null> {
    const secret = bearerOf(request);
    const active = await this.tokens.authenticate(secret);
    if (active) {
      const { tokenId: id, userId, scope, workspaceId } = active;
      return { userId, credential: { kind: 'api_token', id, scope, workspaceId } };
    }
    await this.countFailure(request, secret ?? '');
    return null;
  }

  private async countFailure(request: Request, presented: string): Promise<void> {
    const ip = clientIp(
      request.socket.remoteAddress,
      request.headers['x-forwarded-for'],
      this.config.TRUSTED_PROXY_HOPS,
    );
    // The subject is a hash, never the value: a wrong token may be a right one with a typo.
    const subject = createHash('sha256').update(presented.slice(0, 512), 'utf8').digest('hex');
    const results = [
      await this.rateLimiter.hit(API_TOKEN_FAILURE_IP_LIMIT, ip === undefined ? 'unknown' : ipRateLimitSubject(ip)),
      await this.rateLimiter.hit(API_TOKEN_FAILURE_TOKEN_LIMIT, subject),
    ];
    const refused = results.flatMap((result) => (result.allowed ? [] : [result.retryAfterSeconds]));
    if (refused.length === 0) return;
    this.logger.warn({ event: 'api_token_rate_limited' });
    throw new RateLimitedException(Math.max(...refused));
  }
}
