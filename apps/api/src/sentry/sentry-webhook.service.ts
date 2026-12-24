import { ForbiddenException, Inject, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';
import { ipRateLimitSubject } from '../common/client-ip.js';
import { CLOCK, type Clock } from '../common/clock.js';
import { Database } from '../database/database.js';
import { project, sentryIntegration, sentryIssueLink, workspace } from '../database/schema.js';
import { isPaused } from '../github/github-paused.js';
import { PermissionService } from '../permission/permission.service.js';
import { type RateLimit, RateLimiter } from '../rate-limit/rate-limiter.js';
import { issueCreate } from '../sync/handlers/issue.js';
import { WEBHOOK_SECRET_KEY } from '../webhook/webhook-secret.js';
import { readSentry, type SentryProblem } from './sentry-payload.js';
import { decryptSentrySecret, verifySentrySignature } from './sentry-signature.js';

/** Signed deliveries one integration may send: each can make an issue, so fewer than GitHub's. */
export const SENTRY_DELIVERY_LIMIT: RateLimit = { name: 'sentry_delivery', limit: 60, windowSeconds: 60 };
/** Deliveries without a valid signature from one address, after which it is answered 429. */
export const SENTRY_FAILURE_LIMIT: RateLimit = { name: 'sentry_delivery_failure', limit: 30, windowSeconds: 900 };

export interface SentryRequest {
  readonly integrationId: string;
  /** The bytes as received: the signature is over them. */
  readonly body: Buffer;
  readonly signature: string | undefined;
  readonly resource: string | undefined;
  readonly ip: string | undefined;
}

type Integration = typeof sentryIntegration.$inferSelect;

/** The public endpoint Sentry sends to: the signature, the limits, then one issue for one Sentry issue. */
@Injectable()
export class SentryWebhookService {
  private readonly logger = new Logger(SentryWebhookService.name);

  constructor(
    private readonly database: Database,
    private readonly limiter: RateLimiter,
    private readonly permissions: PermissionService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(WEBHOOK_SECRET_KEY) private readonly key: Buffer,
  ) {}

  async receive(request: SentryRequest): Promise<{ status: 'ok' }> {
    const integration = await this.verify(request);
    let payload: unknown;
    try {
      payload = JSON.parse(request.body.toString('utf8'));
    } catch {
      payload = undefined;
    }
    const found = readSentry(request.resource, payload);
    if (found) await this.createIssue(integration, found);
    else this.logger.debug(`sentry integration ${integration.id}: nothing to make an issue of`);
    return { status: 'ok' };
  }

  /**
   * The issue of a Sentry issue, made once, as the owner who entered the secret, with the handler of `issue.create` so it
   * is numbered, logged and synced like any other. The integration's row is locked, so two alerts of one Sentry issue
   * that arrive together make one. Nothing is made in an archived project or in a workspace that is being deleted.
   * The locks are taken in the one order of apps/api/README.md: the project before the memberships, so a removal or a
   * demotion of that owner waits instead of deadlocking.
   */
  private async createIssue(integration: Integration, found: SentryProblem): Promise<void> {
    await this.database.transaction(async (tx) => {
      // The project first, also before the integration's row, which the project's removal takes with it.
      const [home] = await tx
        .select({ archivedAt: project.archivedAt, deleteAfter: workspace.deleteAfter })
        .from(project)
        .innerJoin(workspace, eq(workspace.id, project.workspaceId))
        .where(and(eq(project.id, integration.projectId), eq(project.workspaceId, integration.workspaceId)))
        .for('no key update', { of: project });
      const [row] = await tx
        .select()
        .from(sentryIntegration)
        .where(eq(sentryIntegration.id, integration.id))
        .for('update');
      if (!row) return;
      const [known] = await tx
        .select({ id: sentryIssueLink.id })
        .from(sentryIssueLink)
        .where(and(eq(sentryIssueLink.workspaceId, row.workspaceId), eq(sentryIssueLink.externalId, found.externalId)));
      if (known) return;
      if (!home || home.archivedAt || home.deleteAfter) {
        this.logger.warn(`sentry integration ${row.id}: no issue made, its project takes none`);
        return;
      }
      const actor = { userId: row.createdBy, workspaceId: row.workspaceId };
      const [member] = await this.permissions.lockCurrentMembers(tx, actor.workspaceId, [actor.userId]);
      // Asked again under the lock: a demotion may have committed since the delivery was accepted.
      if (!member || (await isPaused(this.permissions, tx, row))) return;
      const { rows } = await tx.execute<{ id: string }>(sql`select uuidv7() as id`);
      const id = rows[0]?.id ?? '';
      await issueCreate(
        // The project as it was when the delivery came: the one that is locked.
        {
          id,
          project_id: integration.projectId,
          title: found.title,
          description: found.description,
          // Sentry's text, not a person's: an ID in it names nothing of this workspace.
          references: false,
        },
        { tx, actor, permissions: this.permissions, now: this.clock.now(), origin: 'integration' },
      );
      await tx
        .insert(sentryIssueLink)
        .values({ workspaceId: row.workspaceId, externalId: found.externalId, issueId: id });
    });
  }

  /** Whose delivery this is. An unknown integration, one without a secret and a wrong signature answer alike. */
  private async verify(request: SentryRequest): Promise<Integration> {
    const [row] = await this.database.db
      .select()
      .from(sentryIntegration)
      .where(eq(sentryIntegration.id, request.integrationId));
    const secret = row?.secretEncrypted ? decryptSentrySecret(this.key, row.id, row.secretEncrypted) : null;
    if (row?.secretEncrypted && secret === null) {
      this.logger.warn(`sentry integration ${row.id}: its secret can not be read`);
    }
    // Computed for an unknown integration too, so the answer takes as long.
    const signed = verifySentrySignature(secret ?? 'no secret', request.body, request.signature);
    if (!row || secret === null || !signed) {
      await this.limiter.enforce(SENTRY_FAILURE_LIMIT, ipRateLimitSubject(request.ip ?? 'unknown'));
      throw new UnauthorizedException('The signature does not match');
    }
    await this.limiter.enforce(SENTRY_DELIVERY_LIMIT, row.id);
    if (await isPaused(this.permissions, this.database.db, row)) {
      throw new ForbiddenException(
        'The owner who entered this secret is no longer an owner of the workspace. An owner has to enter it again',
      );
    }
    await this.database.db
      .update(sentryIntegration)
      .set({ lastDeliveryAt: sql`now()`, updatedAt: sql`${sentryIntegration.updatedAt}` })
      .where(eq(sentryIntegration.id, row.id));
    return row;
  }
}
