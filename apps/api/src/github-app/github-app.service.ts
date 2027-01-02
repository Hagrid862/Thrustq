import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type {
  CreateGithubManifest,
  CreateGithubSync,
  GithubApp,
  GithubAppState,
  GithubCode,
  GithubInstallations,
  GithubManifest,
  GithubSync,
  UpdateGithubApp,
} from '@thrustq/shared';
import { and, asc, eq, inArray, type SQLWrapper, sql } from 'drizzle-orm';
import { CONFIG, type Config } from '../config/config.js';
import { type Client, Database, type Transaction } from '../database/database.js';
import {
  githubApp,
  githubSync,
  githubSyncedIssue,
  issueGithub,
  project,
  team,
  workspace,
  workspaceCounter,
} from '../database/schema.js';
import { isPaused } from '../github/github-paused.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import { changes } from '../sync/change-writer.js';
import { WEBHOOK_SECRET_KEY } from '../webhook/webhook-secret.js';
import {
  installationRepositoriesSchema,
  installationSchema,
  manifestConversionSchema,
  repositoryInstallationSchema,
} from './github-api.js';
import { decryptAppSecret, encryptAppSecret } from './github-app-secrets.js';
import { type AppKey, appJwt, GithubClient, GithubError } from './github-client.js';
import { SWEEP_DUE } from './github-lease.js';
import { GithubState } from './github-state.js';
import { isPrivatePlace, syncPause } from './github-sync-pause.js';

export type GithubAppRow = typeof githubApp.$inferSelect;

/** What the app asks GitHub for: what it reads and writes, and nothing more (docs/architecture/github-app.md). */
const PERMISSIONS = {
  metadata: 'read',
  contents: 'read',
  issues: 'write',
  pull_requests: 'write',
  checks: 'read',
  statuses: 'read',
} as const;

// `installation` and `installation_repositories` come to every app without being asked for.
const EVENTS = [
  'pull_request',
  'pull_request_review',
  'push',
  'issues',
  'issue_comment',
  'check_suite',
  'status',
  'repository',
];

/** GitHub takes no longer name, and each must be its own on all of GitHub. */
const APP_NAME_MAX = 34;

/**
 * The GitHub App of a workspace and its issue syncs, for its owners (docs/guides/github-app.md). Someone in no workspace
 * gets 404, a member 403.
 */
@Injectable()
export class GithubAppService {
  private readonly logger = new Logger(GithubAppService.name);
  private readonly appUrl: string;

  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
    private readonly github: GithubClient,
    private readonly states: GithubState,
    @Inject(WEBHOOK_SECRET_KEY) private readonly key: Buffer,
    @Inject(CONFIG) config: Config,
  ) {
    this.appUrl = config.PUBLIC_APP_URL;
  }

  async get(userId: string, workspaceId?: string): Promise<GithubAppState> {
    const actor = await this.owner(this.database.db, userId, workspaceId);
    const row = await this.row(this.database.db, actor.workspaceId);
    if (!row) return { app: null, syncs: [] };
    return { app: await this.toApp(this.database.db, row), syncs: await this.syncs(actor.workspaceId) };
  }

  /** What the browser posts to GitHub to register the app (the manifest flow). */
  async manifest(
    userId: string,
    workspaceId: string | undefined,
    input: CreateGithubManifest,
  ): Promise<GithubManifest> {
    return this.database.transaction(async (tx) => {
      const actor = await this.owner(tx, userId, workspaceId);
      if (await this.row(tx, actor.workspaceId)) throw new ConflictException('A GitHub App is already connected');
      const [found] = await tx.select().from(workspace).where(eq(workspace.id, actor.workspaceId));
      if (!found) throw new NotFoundException();
      const state = await this.states.make(tx, 'manifest', actor);
      const settings = `${this.appUrl}/${found.slug}/settings/github`;
      const base = input.organization
        ? `${this.github.webUrl}/organizations/${input.organization}/settings/apps/new`
        : `${this.github.webUrl}/settings/apps/new`;
      return {
        action: `${base}?state=${state}`,
        manifest: JSON.stringify({
          name: `Thrustq ${found.name}`.slice(0, APP_NAME_MAX).trim(),
          url: this.appUrl,
          hook_attributes: {
            url: `${this.appUrl}/api/integrations/github-app/${actor.workspaceId}/webhook`,
            active: true,
          },
          redirect_url: settings,
          setup_url: settings,
          setup_on_update: true,
          // A sign-in must come back to exactly this address (GitHubAccountService); the slug never changes.
          callback_urls: [`${this.appUrl}/${found.slug}/settings/profile`],
          // Only its owner can install it: the installations listed are all the owner's own.
          public: false,
          default_permissions: PERMISSIONS,
          default_events: EVENTS,
        }),
      };
    });
  }

  /** Back from GitHub: the code is traded for the app's keys, which stay here. */
  async convert(userId: string, workspaceId: string | undefined, input: GithubCode): Promise<GithubApp> {
    const actor = await this.database.transaction(async (tx) => {
      const actor = await this.owner(tx, userId, workspaceId);
      await this.states.take(tx, 'manifest', actor, input.state);
      if (await this.row(tx, actor.workspaceId)) throw new ConflictException('A GitHub App is already connected');
      return actor;
    });
    const made = await this.asGateway(() =>
      this.github.request('POST', `/app-manifests/${input.code}/conversions`, { schema: manifestConversionSchema }),
    );
    return this.database.transaction(async (tx) => {
      await this.owner(tx, userId, actor.workspaceId);
      const encrypt = (field: Parameters<typeof encryptAppSecret>[2], value: string) =>
        encryptAppSecret(this.key, actor.workspaceId, field, value);
      const [row] = await tx
        .insert(githubApp)
        .values({
          workspaceId: actor.workspaceId,
          appId: made.id,
          slug: made.slug,
          name: made.name,
          ownerLogin: made.owner.login,
          htmlUrl: made.html_url,
          clientId: made.client_id,
          clientSecretEncrypted: encrypt('client_secret', made.client_secret),
          privateKeyEncrypted: encrypt('private_key', made.pem),
          webhookSecretEncrypted: encrypt('webhook_secret', made.webhook_secret),
          createdBy: userId,
        })
        .onConflictDoNothing({ target: githubApp.workspaceId })
        .returning();
      if (!row) throw new ConflictException('A GitHub App is already connected');
      this.logger.log(`github app ${row.appId} registered for workspace ${actor.workspaceId}`);
      return this.toApp(tx, row);
    });
  }

  async update(userId: string, workspaceId: string | undefined, input: UpdateGithubApp): Promise<GithubApp> {
    return this.database.transaction(async (tx) => {
      const actor = await this.owner(tx, userId, workspaceId);
      const [row] = await tx
        .update(githubApp)
        .set({ linkComments: input.linkComments, linkCommits: input.linkCommits, updatedAt: sql`now()` })
        .where(eq(githubApp.workspaceId, actor.workspaceId))
        .returning();
      if (!row) throw new NotFoundException();
      return this.toApp(tx, row);
    });
  }

  /** The owner now answers for the app: it reads and writes as them. */
  async takeOver(userId: string, workspaceId?: string): Promise<GithubApp> {
    return this.database.transaction(async (tx) => {
      const actor = await this.owner(tx, userId, workspaceId);
      const [row] = await tx
        .update(githubApp)
        .set({ createdBy: userId, updatedAt: sql`now()` })
        .where(eq(githubApp.workspaceId, actor.workspaceId))
        .returning();
      if (!row) throw new NotFoundException();
      return this.toApp(tx, row);
    });
  }

  /** Forgets the app and its keys. Issues and links stay. The app itself is deleted on GitHub by its owner. */
  async remove(userId: string, workspaceId?: string): Promise<GithubAppState> {
    return this.database.transaction(async (tx) => {
      const actor = await this.owner(tx, userId, workspaceId);
      const [row] = await tx.delete(githubApp).where(eq(githubApp.workspaceId, actor.workspaceId)).returning();
      if (!row) throw new NotFoundException();
      const unlinked = await tx.delete(issueGithub).where(eq(issueGithub.workspaceId, actor.workspaceId)).returning();
      await changes.delete(tx, 'issue_github', unlinked);
      this.github.forget(row.appId);
      this.logger.log(`github app ${row.appId} removed from workspace ${actor.workspaceId}`);
      return { app: null, syncs: [] };
    });
  }

  /** Where the app is installed and which repositories each installation gives it, asked of GitHub. */
  async installations(userId: string, workspaceId?: string): Promise<GithubInstallations> {
    const { app } = await this.appOf(userId, workspaceId);
    return this.asGateway(async () => {
      const found = await this.github.list('/app/installations', {
        schema: installationSchema.array(),
        token: appJwt(app),
      });
      const installations = [];
      for (const installation of found) {
        if (installation.suspended_at || !installation.account) continue;
        const token = await this.github.installationToken(app, installation.id);
        const repositories = await this.github.list(
          '/installation/repositories',
          { schema: installationRepositoriesSchema, token },
          10,
          (answer) => answer.repositories,
        );
        installations.push({
          id: installation.id,
          account: installation.account.login,
          manageUrl: installation.html_url,
          repositories: repositories.map((r) => ({ id: r.id, name: r.full_name, private: r.private })),
        });
      }
      return { installations };
    });
  }

  /** Starts syncing one repository's issues with one project. Only issues made from now on are synced. */
  async createSync(userId: string, workspaceId: string | undefined, input: CreateGithubSync): Promise<GithubSync> {
    const { app, row } = await this.appOf(userId, workspaceId);
    // A token for that repository alone is refused unless this app's installation holds it.
    const repository = await this.asGateway(async () => {
      try {
        const token = await this.github.installationToken(app, input.installationId, input.repositoryId);
        const found = await this.github.list(
          '/installation/repositories',
          { schema: installationRepositoriesSchema, token },
          1,
          (answer) => answer.repositories,
        );
        return found.find((r) => r.id === input.repositoryId);
      } catch (error) {
        if (error instanceof GithubError && (error.gone || error.status === 422)) return undefined;
        throw error;
      }
    });
    if (!repository) throw new NotFoundException('The app has no access to that repository');

    const id = await this.database.transaction(async (tx) => {
      const actor = await this.owner(tx, userId, row.workspaceId);
      const found = await this.permissions.findVisibleProject(tx, actor, input.projectId);
      if (!found) throw new NotFoundException('No such project');
      if (found.archivedAt) throw new ConflictException('The project is archived');
      const [place] = await tx.select({ access: team.access }).from(team).where(eq(team.id, found.teamId));
      const hidden = isPrivatePlace({ projectAccess: found.access, teamAccess: place?.access ?? 'private' });
      if (input.direction === 'two_way' && hidden) {
        throw new ConflictException('A private project or team can only import issues: nothing of it goes to GitHub');
      }
      if (!repository.private && !input.publicConfirmed) {
        throw new ConflictException('The repository is public: confirm that anyone may read what is synced to it');
      }
      const [counter] = await tx
        .select({ lastSeq: workspaceCounter.lastSeq })
        .from(workspaceCounter)
        .where(eq(workspaceCounter.workspaceId, actor.workspaceId));
      const [made] = await tx
        .insert(githubSync)
        .values({
          workspaceId: actor.workspaceId,
          appId: row.id,
          installationId: input.installationId,
          repositoryId: repository.id,
          repository: repository.full_name,
          repositoryPrivate: repository.private,
          publicAllowed: !repository.private,
          projectId: found.id,
          direction: input.direction,
          changeSeq: counter?.lastSeq ?? 0,
        })
        .onConflictDoNothing()
        .returning({ id: githubSync.id });
      if (!made) {
        throw new ConflictException(
          'This repository is already synced, or the project already syncs both ways with another one',
        );
      }
      this.logger.log(`github sync ${made.id} made in workspace ${actor.workspaceId}`);
      return made.id;
    });
    return this.syncOf(row.workspaceId, id);
  }

  /** Runs a sync again after its private repository became public, or after the access it lost came back. */
  async resumeSync(userId: string, workspaceId: string | undefined, syncId: string): Promise<GithubSync> {
    const installationId = await this.installationNow(userId, workspaceId, syncId);
    const workspaceOf = await this.database.transaction(async (tx) => {
      const actor = await this.owner(tx, userId, workspaceId);
      const [found] = await tx
        .select()
        .from(githubSync)
        .where(and(eq(githubSync.id, syncId), eq(githubSync.workspaceId, actor.workspaceId)))
        .for('update');
      if (!found) throw new NotFoundException();
      if (found.lostAccess && installationId === null) {
        throw new ConflictException('The app has no access to that repository yet. Install it there first');
      }
      await tx
        .update(githubSync)
        .set({
          // Only a pause that says the repository is public is an answer about that: else it may turn public unnoticed.
          ...(!found.lostAccess && !found.repositoryPrivate && { publicAllowed: true }),
          lostAccess: false,
          ...(installationId !== null && { installationId }),
          sweptAt: SWEEP_DUE,
          problem: null,
          updatedAt: sql`now()`,
        })
        .where(eq(githubSync.id, syncId));
      return actor.workspaceId;
    });
    return this.syncOf(workspaceOf, syncId);
  }

  /**
   * The installation that holds a sync's repository now: an app installed anew has another id. `null` when GitHub
   * does not say, and the one kept stays.
   */
  private async installationNow(userId: string, workspaceId: string | undefined, syncId: string) {
    const actor = await this.owner(this.database.db, userId, workspaceId);
    const [sync] = await this.database.db
      .select({ repository: githubSync.repository, lostAccess: githubSync.lostAccess })
      .from(githubSync)
      .where(and(eq(githubSync.id, syncId), eq(githubSync.workspaceId, actor.workspaceId)));
    if (!sync) throw new NotFoundException();
    try {
      const { app } = await this.appOf(userId, workspaceId);
      const found = await this.github.request('GET', `/repos/${sync.repository}/installation`, {
        schema: repositoryInstallationSchema,
        token: appJwt(app),
      });
      return found.id;
    } catch (error) {
      // A paused app or keys that can't be read: GitHub can't be asked. Only lost access needs its answer.
      if (error instanceof GithubError || (error instanceof ConflictException && !sync.lostAccess)) return null;
      throw error;
    }
  }

  /** Stops syncing. Both sides keep their issues; none is linked any more. */
  async removeSync(userId: string, workspaceId: string | undefined, syncId: string): Promise<GithubAppState> {
    await this.database.transaction(async (tx) => {
      const actor = await this.owner(tx, userId, workspaceId);
      const [row] = await tx
        .select({ id: githubSync.id })
        .from(githubSync)
        .where(and(eq(githubSync.id, syncId), eq(githubSync.workspaceId, actor.workspaceId)))
        .for('update');
      if (!row) throw new NotFoundException();
      await unlinkIssues(
        tx,
        tx
          .select({ id: githubSyncedIssue.issueId })
          .from(githubSyncedIssue)
          .where(eq(githubSyncedIssue.syncId, row.id)),
      );
      await tx.delete(githubSync).where(eq(githubSync.id, row.id));
      this.logger.log(`github sync ${row.id} removed`);
    });
    return this.get(userId, workspaceId);
  }

  /** The app of an owner's workspace with its key, for a request to GitHub. */
  private async appOf(userId: string, workspaceId?: string): Promise<{ app: AppKey; row: GithubAppRow }> {
    const actor = await this.owner(this.database.db, userId, workspaceId);
    const row = await this.row(this.database.db, actor.workspaceId);
    if (!row) throw new NotFoundException();
    if (await isPaused(this.permissions, this.database.db, row)) {
      throw new ConflictException('The owner who connected the app is no longer an owner. Take it over first');
    }
    const privateKey = decryptAppSecret(this.key, row.workspaceId, 'private_key', row.privateKeyEncrypted);
    if (privateKey === null) {
      throw new ConflictException('The stored keys can not be read. Remove the app and register it again');
    }
    return { app: { appId: row.appId, privateKey }, row };
  }

  private async asGateway<T>(ask: () => Promise<T>): Promise<T> {
    try {
      return await ask();
    } catch (error) {
      if (!(error instanceof GithubError)) throw error;
      this.logger.warn(error.message);
      throw new ConflictException('GitHub did not answer. Check that the app still exists, then try again');
    }
  }

  private async owner(client: Client, userId: string, workspaceId?: string): Promise<Actor> {
    const actor = await this.permissions.actingWorkspace(client, userId, workspaceId);
    await this.permissions.assertOwner(client, actor);
    return actor;
  }

  private async row(client: Client, workspaceId: string): Promise<GithubAppRow | undefined> {
    const [row] = await client.select().from(githubApp).where(eq(githubApp.workspaceId, workspaceId));
    return row;
  }

  private async toApp(client: Client, row: GithubAppRow): Promise<GithubApp> {
    return {
      id: row.id,
      name: row.name,
      owner: row.ownerLogin,
      url: row.htmlUrl,
      installUrl: `${this.github.webUrl}/apps/${row.slug}/installations/new`,
      linkComments: row.linkComments,
      linkCommits: row.linkCommits,
      lastDeliveryAt: row.lastDeliveryAt?.toISOString() ?? null,
      paused: await isPaused(this.permissions, client, row),
      unreadable: decryptAppSecret(this.key, row.workspaceId, 'private_key', row.privateKeyEncrypted) === null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  private async syncOf(workspaceId: string, syncId: string): Promise<GithubSync> {
    const found = (await this.syncs(workspaceId)).find((sync) => sync.id === syncId);
    if (!found) throw new NotFoundException();
    return found;
  }

  private async syncs(workspaceId: string): Promise<GithubSync[]> {
    const rows = await this.database.db
      .select({ sync: githubSync, projectAccess: project.access, teamAccess: team.access })
      .from(githubSync)
      .innerJoin(project, eq(project.id, githubSync.projectId))
      .innerJoin(team, eq(team.id, project.teamId))
      .where(eq(githubSync.workspaceId, workspaceId))
      .orderBy(asc(githubSync.createdAt), asc(githubSync.id));
    return rows.map(({ sync, projectAccess, teamAccess }) => ({
      id: sync.id,
      repository: sync.repository,
      repositoryPrivate: sync.repositoryPrivate,
      projectId: sync.projectId,
      direction: sync.direction,
      paused: syncPause({ ...sync, projectAccess, teamAccess }),
      problem: sync.problem,
      createdAt: sync.createdAt.toISOString(),
    }));
  }
}

/** Takes the GitHub issue off the issues named, and tells their readers. Lock order: the rows, then the change writer. */
async function unlinkIssues(tx: Transaction, issueIds: SQLWrapper): Promise<void> {
  const unlinked = await tx.delete(issueGithub).where(inArray(issueGithub.issueId, issueIds)).returning();
  if (unlinked.length > 0) await changes.delete(tx, 'issue_github', unlinked);
}
