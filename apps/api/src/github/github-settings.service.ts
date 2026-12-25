import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  DEFAULT_GIT_AUTOMATION,
  type GitAutomation,
  type GithubIntegration,
  type GithubIntegrationState,
  type GithubIntegrationWithSecret,
  type GitSettings,
  type UpdateGithubIntegration,
  type UpdateGitSettings,
} from '@thrustq/shared';
import { eq, sql } from 'drizzle-orm';
import { CONFIG, type Config } from '../config/config.js';
import { type Client, Database, type Transaction } from '../database/database.js';
import { githubIntegration, gitSettings, teamGitAutomation } from '../database/schema.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import { changes } from '../sync/change-writer.js';
import { createWebhookSecret, WEBHOOK_SECRET_KEY } from '../webhook/webhook-secret.js';
import { isPaused } from './github-paused.js';
import { encryptGithubSecret } from './github-secret.js';
import { gitlabToken } from './gitlab-token.js';

type IntegrationRow = typeof githubIntegration.$inferSelect;

/**
 * The settings of the integration (docs/guides/github.md). Owners only: someone in no workspace gets 404, a member 403,
 * and everything is of the workspace named (`PermissionService.actingWorkspace`, #716).
 */
@Injectable()
export class GithubSettings {
  private readonly logger = new Logger(GithubSettings.name);
  private readonly appUrl: string;

  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
    @Inject(WEBHOOK_SECRET_KEY) private readonly key: Buffer,
    @Inject(CONFIG) config: Config,
  ) {
    this.appUrl = config.PUBLIC_APP_URL;
  }

  async get(userId: string, workspaceId?: string): Promise<GithubIntegrationState> {
    const actor = await this.ownerActor(this.database.db, userId, workspaceId);
    const [row] = await this.database.db
      .select()
      .from(githubIntegration)
      .where(eq(githubIntegration.workspaceId, actor.workspaceId));
    if (!row) return { integration: null };
    return { integration: this.toIntegration(row, await isPaused(this.permissions, this.database.db, row)) };
  }

  async create(userId: string, workspaceId?: string): Promise<GithubIntegrationWithSecret> {
    return this.database.transaction(async (tx) => {
      const actor = await this.ownerActor(tx, userId, workspaceId);
      // The id is needed before the row: the secret is bound to it.
      const { rows } = await tx.execute<{ id: string }>(sql`select uuidv7() as id`);
      const id = rows[0]?.id ?? '';
      const secret = createWebhookSecret();
      const [row] = await tx
        .insert(githubIntegration)
        .values({
          id,
          workspaceId: actor.workspaceId,
          createdBy: userId,
          secretEncrypted: encryptGithubSecret(this.key, id, secret),
        })
        .onConflictDoNothing({ target: githubIntegration.workspaceId })
        .returning();
      if (!row) throw new ConflictException('GitHub is already connected');
      this.logger.log(`github integration ${row.id} made in workspace ${actor.workspaceId}`);
      return this.withSecret(row, secret);
    });
  }

  async update(
    userId: string,
    workspaceId: string | undefined,
    input: UpdateGithubIntegration,
  ): Promise<GithubIntegration> {
    return this.database.transaction(async (tx) => {
      const actor = await this.ownerActor(tx, userId, workspaceId);
      const [row] = await tx
        .update(githubIntegration)
        .set({ linkCommits: input.linkCommits })
        .where(eq(githubIntegration.workspaceId, actor.workspaceId))
        .returning();
      if (!row) throw new NotFoundException();
      return this.toIntegration(row, await isPaused(this.permissions, tx, row));
    });
  }

  /** A new secret, shown once. The old one stops working at once. The owner now answers for the integration. */
  async rotateSecret(userId: string, workspaceId?: string): Promise<GithubIntegrationWithSecret> {
    return this.database.transaction(async (tx) => {
      const actor = await this.ownerActor(tx, userId, workspaceId);
      const [current] = await tx
        .select({ id: githubIntegration.id })
        .from(githubIntegration)
        .where(eq(githubIntegration.workspaceId, actor.workspaceId))
        .for('update');
      if (!current) throw new NotFoundException();
      const secret = createWebhookSecret();
      const [row] = await tx
        .update(githubIntegration)
        .set({ secretEncrypted: encryptGithubSecret(this.key, current.id, secret), createdBy: userId })
        .where(eq(githubIntegration.id, current.id))
        .returning();
      if (!row) throw new NotFoundException();
      this.logger.log(`github integration ${row.id} secret rotated`);
      return this.withSecret(row, secret);
    });
  }

  /** Disconnects. The links already made stay on their issues. */
  async remove(userId: string, workspaceId?: string): Promise<GithubIntegrationState> {
    return this.database.transaction(async (tx) => {
      const actor = await this.ownerActor(tx, userId, workspaceId);
      const [row] = await tx
        .delete(githubIntegration)
        .where(eq(githubIntegration.workspaceId, actor.workspaceId))
        .returning({ id: githubIntegration.id });
      if (!row) throw new NotFoundException();
      this.logger.log(`github integration ${row.id} deleted`);
      return { integration: null };
    });
  }

  /** The workspace's branch name format. It syncs, so every member's "Copy git branch name" uses it. */
  async setBranchFormat(
    userId: string,
    workspaceId: string | undefined,
    input: UpdateGitSettings,
  ): Promise<GitSettings> {
    return this.database.transaction(async (tx) => {
      const actor = await this.ownerActor(tx, userId, workspaceId);
      const { branchFormat } = input;
      const [row] = await tx
        .insert(gitSettings)
        .values({ workspaceId: actor.workspaceId, branchFormat })
        .onConflictDoUpdate({
          target: gitSettings.workspaceId,
          set: { branchFormat },
          // The same format again changes nothing, and writes no change.
          setWhere: sql`${gitSettings.branchFormat} <> excluded.branch_format`,
        })
        .returning({ id: gitSettings.id });
      if (row) await changes.upsert(tx, 'git_settings', row.id);
      return { branchFormat };
    });
  }

  async automation(userId: string, teamId: string): Promise<GitAutomation> {
    const actor = await this.ownerOfTeam(this.database.db, userId, teamId);
    await this.permissions.assertCanSeeTeam(this.database.db, actor, teamId);
    const [row] = await this.database.db
      .select({ rules: teamGitAutomation.rules })
      .from(teamGitAutomation)
      .where(eq(teamGitAutomation.teamId, teamId));
    return row?.rules ?? { ...DEFAULT_GIT_AUTOMATION, branchRules: [] };
  }

  async setAutomation(userId: string, teamId: string, rules: GitAutomation): Promise<GitAutomation> {
    return this.database.transaction(async (tx: Transaction) => {
      const actor = await this.ownerOfTeam(tx, userId, teamId);
      await this.permissions.assertCanSeeTeam(tx, actor, teamId);
      await tx
        .insert(teamGitAutomation)
        .values({ teamId, rules })
        .onConflictDoUpdate({ target: teamGitAutomation.teamId, set: { rules, updatedAt: sql`now()` } });
      return rules;
    });
  }

  private async ownerActor(client: Client, userId: string, workspaceId?: string): Promise<Actor> {
    const actor = await this.permissions.actingWorkspace(client, userId, workspaceId);
    await this.permissions.assertOwner(client, actor);
    return actor;
  }

  /** `ownerActor` in the workspace of the team named: 404 for one that doesn't exist. */
  private async ownerOfTeam(client: Client, userId: string, teamId: string): Promise<Actor> {
    const actor = await this.permissions.actorOfRow(client, userId, 'team', teamId);
    await this.permissions.assertOwner(client, actor);
    return actor;
  }

  private withSecret(row: IntegrationRow, secret: string): GithubIntegrationWithSecret {
    return { integration: this.toIntegration(row, false), secret, gitlabToken: gitlabToken(secret) };
  }

  private toIntegration(row: IntegrationRow, paused: boolean): GithubIntegration {
    return {
      id: row.id,
      webhookUrl: `${this.appUrl}/api/integrations/github/${row.id}/webhook`,
      gitlabWebhookUrl: `${this.appUrl}/api/integrations/gitlab/${row.id}/webhook`,
      linkCommits: row.linkCommits,
      lastDeliveryAt: row.lastDeliveryAt?.toISOString() ?? null,
      paused,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
