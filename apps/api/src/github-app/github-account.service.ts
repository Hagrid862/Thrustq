import { ConflictException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { GithubAccount, GithubAuthorize, GithubCode } from '@thrustq/shared';
import { and, eq, ne } from 'drizzle-orm';
import { CONFIG, type Config } from '../config/config.js';
import { type Client, Database } from '../database/database.js';
import { githubAccount, githubApp, workspace } from '../database/schema.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import { WEBHOOK_SECRET_KEY } from '../webhook/webhook-secret.js';
import { oauthTokenSchema, userSchema } from './github-api.js';
import { decryptAppSecret } from './github-app-secrets.js';
import { GithubClient, GithubError } from './github-client.js';
import { GithubState } from './github-state.js';

/**
 * A member's connected GitHub account (docs/guides/github-app.md): how their assignments and comments are matched with
 * GitHub's. GitHub is asked once who signed in; no token of theirs is kept.
 */
@Injectable()
export class GithubAccountService {
  private readonly logger = new Logger(GithubAccountService.name);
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

  async get(userId: string, workspaceId?: string): Promise<GithubAccount> {
    const actor = await this.member(this.database.db, userId, workspaceId);
    const [app] = await this.database.db
      .select({ id: githubApp.id })
      .from(githubApp)
      .where(eq(githubApp.workspaceId, actor.workspaceId));
    const [account] = await this.database.db
      .select({ login: githubAccount.login })
      .from(githubAccount)
      .where(and(eq(githubAccount.workspaceId, actor.workspaceId), eq(githubAccount.userId, userId)));
    return { available: app !== undefined, login: account?.login ?? null };
  }

  async authorize(userId: string, workspaceId?: string): Promise<GithubAuthorize> {
    return this.database.transaction(async (tx) => {
      const actor = await this.member(tx, userId, workspaceId);
      const [found] = await tx
        .select({ clientId: githubApp.clientId, slug: workspace.slug })
        .from(githubApp)
        .innerJoin(workspace, eq(workspace.id, githubApp.workspaceId))
        .where(eq(githubApp.workspaceId, actor.workspaceId));
      if (!found) throw new NotFoundException('This workspace has no GitHub App');
      const url = new URL(`${this.github.webUrl}/login/oauth/authorize`);
      url.searchParams.set('client_id', found.clientId);
      url.searchParams.set('redirect_uri', `${this.appUrl}/${found.slug}/settings/profile`);
      url.searchParams.set('state', await this.states.make(tx, 'account', actor));
      url.searchParams.set('allow_signup', 'false');
      return { url: url.toString() };
    });
  }

  async connect(userId: string, workspaceId: string | undefined, input: GithubCode): Promise<GithubAccount> {
    const { actor, app } = await this.database.transaction(async (tx) => {
      const actor = await this.member(tx, userId, workspaceId);
      await this.states.take(tx, 'account', actor, input.state);
      const [app] = await tx.select().from(githubApp).where(eq(githubApp.workspaceId, actor.workspaceId));
      if (!app) throw new NotFoundException('This workspace has no GitHub App');
      return { actor, app };
    });
    const user = await this.signedInUser(app, input.code);
    return this.database.transaction(async (tx) => {
      const [other] = await tx
        .select({ id: githubAccount.id })
        .from(githubAccount)
        .where(
          and(
            eq(githubAccount.workspaceId, actor.workspaceId),
            eq(githubAccount.githubUserId, user.id),
            ne(githubAccount.userId, userId),
          ),
        );
      if (other) throw new ConflictException('That GitHub account is connected to another member');
      await tx
        .insert(githubAccount)
        .values({ workspaceId: actor.workspaceId, userId, githubUserId: user.id, login: user.login })
        .onConflictDoUpdate({
          target: [githubAccount.workspaceId, githubAccount.userId],
          set: { githubUserId: user.id, login: user.login },
        });
      return { available: true, login: user.login };
    });
  }

  async disconnect(userId: string, workspaceId?: string): Promise<GithubAccount> {
    const actor = await this.member(this.database.db, userId, workspaceId);
    await this.database.db
      .delete(githubAccount)
      .where(and(eq(githubAccount.workspaceId, actor.workspaceId), eq(githubAccount.userId, userId)));
    return this.get(userId, actor.workspaceId);
  }

  private async signedInUser(app: typeof githubApp.$inferSelect, code: string) {
    const secret = decryptAppSecret(this.key, app.workspaceId, 'client_secret', app.clientSecretEncrypted);
    if (secret === null) throw new ConflictException('The stored keys can not be read. An owner has to register again');
    try {
      const answer = await this.github.web(
        '/login/oauth/access_token',
        { client_id: app.clientId, client_secret: secret, code },
        oauthTokenSchema,
      );
      if (!answer.access_token) throw new ConflictException('GitHub did not take the sign-in. Try again');
      return await this.github.request('GET', '/user', { schema: userSchema, token: answer.access_token });
    } catch (error) {
      if (!(error instanceof GithubError)) throw error;
      this.logger.warn(error.message);
      throw new ConflictException('GitHub did not answer. Try again');
    }
  }

  private async member(client: Client, userId: string, workspaceId?: string): Promise<Actor> {
    const actor = await this.permissions.actingWorkspace(client, userId, workspaceId);
    await this.permissions.assertMember(client, actor);
    return actor;
  }
}
