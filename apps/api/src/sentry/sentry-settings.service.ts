import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { SaveSentryIntegration, SentryIntegration, SentryIntegrationState } from '@thrustq/shared';
import { eq, sql } from 'drizzle-orm';
import { CONFIG, type Config } from '../config/config.js';
import { type Client, Database } from '../database/database.js';
import { sentryIntegration } from '../database/schema.js';
import { isPaused } from '../github/github-paused.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import { WEBHOOK_SECRET_KEY } from '../webhook/webhook-secret.js';
import { encryptSentrySecret } from './sentry-signature.js';

type IntegrationRow = typeof sentryIntegration.$inferSelect;

/**
 * The settings of the Sentry integration (#707). Owners only, of the workspace named (`workspace_id`, #716): a workspace
 * the person is not in is 404, a member 403. The client secret is written and never read back.
 */
@Injectable()
export class SentrySettings {
  private readonly logger = new Logger(SentrySettings.name);
  private readonly appUrl: string;

  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
    @Inject(WEBHOOK_SECRET_KEY) private readonly key: Buffer,
    @Inject(CONFIG) config: Config,
  ) {
    this.appUrl = config.PUBLIC_APP_URL;
  }

  async get(userId: string, workspaceId?: string): Promise<SentryIntegrationState> {
    const actor = await this.ownerActor(this.database.db, userId, workspaceId);
    const [row] = await this.database.db
      .select()
      .from(sentryIntegration)
      .where(eq(sentryIntegration.workspaceId, actor.workspaceId));
    return { integration: row ? await this.toIntegration(this.database.db, row) : null };
  }

  /** Connects, or changes the project or the secret. Whoever enters the secret answers for the integration. */
  async save(
    userId: string,
    workspaceId: string | undefined,
    input: SaveSentryIntegration,
  ): Promise<SentryIntegrationState> {
    return this.database.transaction(async (tx) => {
      const actor = await this.ownerActor(tx, userId, workspaceId);
      const project = await this.permissions.assertCanSeeProject(tx, actor, input.projectId);
      if (project.archivedAt) throw new ConflictException('This project is archived');
      // The id is needed before the secret is encrypted: the secret is bound to it.
      await tx
        .insert(sentryIntegration)
        .values({ workspaceId: actor.workspaceId, projectId: project.id, createdBy: userId })
        .onConflictDoNothing({ target: sentryIntegration.workspaceId });
      const [current] = await tx
        .select({ id: sentryIntegration.id })
        .from(sentryIntegration)
        .where(eq(sentryIntegration.workspaceId, actor.workspaceId))
        .for('update');
      if (!current) throw new NotFoundException();
      const secret = input.clientSecret;
      const [row] = await tx
        .update(sentryIntegration)
        .set({
          projectId: project.id,
          updatedAt: sql`now()`,
          ...(secret !== undefined && {
            secretEncrypted: encryptSentrySecret(this.key, current.id, secret),
            createdBy: userId,
          }),
        })
        .where(eq(sentryIntegration.id, current.id))
        .returning();
      if (!row) throw new NotFoundException();
      this.logger.log(`sentry integration ${row.id} saved`);
      return { integration: await this.toIntegration(tx, row) };
    });
  }

  /** Disconnects. The issues already made stay. */
  async remove(userId: string, workspaceId?: string): Promise<SentryIntegrationState> {
    return this.database.transaction(async (tx) => {
      const actor = await this.ownerActor(tx, userId, workspaceId);
      const [row] = await tx
        .delete(sentryIntegration)
        .where(eq(sentryIntegration.workspaceId, actor.workspaceId))
        .returning({ id: sentryIntegration.id });
      if (!row) throw new NotFoundException();
      this.logger.log(`sentry integration ${row.id} deleted`);
      return { integration: null };
    });
  }

  private async ownerActor(client: Client, userId: string, workspaceId?: string): Promise<Actor> {
    const actor = await this.permissions.actingWorkspace(client, userId, workspaceId);
    await this.permissions.assertOwner(client, actor);
    return actor;
  }

  private async toIntegration(client: Client, row: IntegrationRow): Promise<SentryIntegration> {
    return {
      id: row.id,
      webhookUrl: `${this.appUrl}/api/integrations/sentry/${row.id}/webhook`,
      projectId: row.projectId,
      hasSecret: row.secretEncrypted !== null,
      lastDeliveryAt: row.lastDeliveryAt?.toISOString() ?? null,
      paused: await isPaused(this.permissions, client, row),
      createdAt: row.createdAt.toISOString(),
    };
  }
}
