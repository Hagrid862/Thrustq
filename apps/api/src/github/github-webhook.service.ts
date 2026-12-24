import { ForbiddenException, Inject, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { ipRateLimitSubject } from '../common/client-ip.js';
import { Database } from '../database/database.js';
import { githubIntegration } from '../database/schema.js';
import { PermissionService } from '../permission/permission.service.js';
import { type RateLimit, RateLimiter } from '../rate-limit/rate-limiter.js';
import { WEBHOOK_SECRET_KEY } from '../webhook/webhook-secret.js';
import { type Delivery, GithubEvents } from './github-events.service.js';
import { isPaused } from './github-paused.js';
import { pullRequestEventSchema, pushEventSchema } from './github-payload.js';
import { decryptGithubSecret } from './github-secret.js';
import { verifyGithubSignature } from './github-signature.js';
import { isTrusted } from './github-trust.js';
import { readGitlabPush, readMergeRequest } from './gitlab-payload.js';
import { verifyGitlabToken } from './gitlab-token.js';

/** Deliveries with a valid signature that one integration may send. */
export const GITHUB_DELIVERY_LIMIT: RateLimit = { name: 'github_delivery', limit: 600, windowSeconds: 60 };
/**
 * Deliveries without a valid signature from one address, after which it is answered 429. Valid ones don't count and are
 * never refused for it: GitHub sends every repository's deliveries from the same addresses.
 */
export const GITHUB_FAILURE_LIMIT: RateLimit = { name: 'github_delivery_failure', limit: 30, windowSeconds: 900 };

export interface GithubRequest {
  readonly integrationId: string;
  /** The bytes as received: the signature is over them. */
  readonly body: Buffer;
  readonly contentType: string | undefined;
  /** GitHub's signature of the body, or GitLab's token. */
  readonly signature: string | undefined;
  readonly event: string | undefined;
  readonly ip: string | undefined;
}

/** The delivery's JSON, sent as the body or, with GitHub's other content type, as the form field `payload`. */
function payloadOf(body: Buffer, contentType: string | undefined): unknown {
  const text = body.toString('utf8');
  const json = contentType?.toLowerCase().startsWith('application/x-www-form-urlencoded')
    ? new URLSearchParams(text).get('payload')
    : text;
  try {
    return JSON.parse(json ?? '');
  } catch {
    return undefined;
  }
}

/** Whether the delivery proves it knows the integration's secret. */
type Proof = (secret: string, request: GithubRequest) => boolean;

const signedByGithub: Proof = (secret, request) => verifyGithubSignature(secret, request.body, request.signature);
const sentByGitlab: Proof = (secret, request) => verifyGitlabToken(secret, request.signature);

/** The public endpoints GitHub and GitLab send to: the proof, the limits, then what the event does. */
@Injectable()
export class GithubWebhookService {
  private readonly logger = new Logger(GithubWebhookService.name);

  constructor(
    private readonly database: Database,
    private readonly limiter: RateLimiter,
    private readonly events: GithubEvents,
    private readonly permissions: PermissionService,
    @Inject(WEBHOOK_SECRET_KEY) private readonly key: Buffer,
  ) {}

  async receiveGitlab(request: GithubRequest): Promise<{ status: 'ok' }> {
    const delivery = await this.verify(request, sentByGitlab, 'gitlab');
    const payload = payloadOf(request.body, request.contentType);
    if (request.event === 'Merge Request Hook') {
      const read = readMergeRequest(payload);
      if (read) await this.events.pullRequest(delivery, read.event, read.reviewed);
      else this.unread(request);
    } else if (request.event === 'Push Hook') {
      const read = readGitlabPush(payload);
      if (read) await this.events.push(delivery, read);
      else this.unread(request);
    }
    return { status: 'ok' };
  }

  async receive(request: GithubRequest): Promise<{ status: 'ok' }> {
    const delivery = await this.verify(request, signedByGithub, 'github');
    const payload = payloadOf(request.body, request.contentType);
    if (request.event === 'pull_request' || request.event === 'pull_request_review') {
      const parsed = pullRequestEventSchema.safeParse(payload);
      if (parsed.success) {
        const { review, pull_request: pr } = parsed.data;
        // Someone else's review puts the pull request in review; the author's answers to one don't, nor a passer-by's.
        const reviewed =
          request.event === 'pull_request_review' &&
          parsed.data.action === 'submitted' &&
          review?.user?.login !== pr.user?.login &&
          isTrusted(review?.author_association, parsed.data.repository);
        await this.events.pullRequest(delivery, parsed.data, reviewed);
      } else {
        this.unread(request);
      }
    } else if (request.event === 'push') {
      const parsed = pushEventSchema.safeParse(payload);
      if (parsed.success) await this.events.push(delivery, parsed.data);
      else this.unread(request);
    }
    // `ping` and every other event: received, nothing to do.
    return { status: 'ok' };
  }

  /**
   * Whose delivery this is, once its proof is checked. An unknown integration and a wrong proof answer alike.
   */
  private async verify(request: GithubRequest, proof: Proof, via: Delivery['via']): Promise<Delivery> {
    const [row] = await this.database.db
      .select()
      .from(githubIntegration)
      .where(eq(githubIntegration.id, request.integrationId));
    const secret = row ? decryptGithubSecret(this.key, row.id, row.secretEncrypted) : null;
    if (row && secret === null) this.logger.warn(`github integration ${row.id}: its secret can not be read`);
    // Computed for an unknown integration too, so the answer takes as long.
    const signed = proof(secret ?? 'no secret', request);
    if (!row || secret === null || !signed) {
      await this.limiter.enforce(GITHUB_FAILURE_LIMIT, ipRateLimitSubject(request.ip ?? 'unknown'));
      throw new UnauthorizedException('The signature does not match');
    }
    await this.limiter.enforce(GITHUB_DELIVERY_LIMIT, row.id);
    // The secret was shown to one owner. One who is no longer an owner keeps a copy that must not work (P12).
    if (await isPaused(this.permissions, this.database.db, row)) {
      throw new ForbiddenException(
        'The owner who made this secret is no longer an owner of the workspace. An owner has to rotate it',
      );
    }
    await this.database.db
      .update(githubIntegration)
      .set({ lastDeliveryAt: sql`now()`, updatedAt: sql`${githubIntegration.updatedAt}` })
      .where(eq(githubIntegration.id, row.id));
    return { workspaceId: row.workspaceId, actorId: row.createdBy, linkCommits: row.linkCommits, via };
  }

  private unread(request: GithubRequest): void {
    this.logger.warn(`github integration ${request.integrationId}: a ${request.event} delivery could not be read`);
  }
}
