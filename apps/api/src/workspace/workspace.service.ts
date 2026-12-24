import { ConflictException, ForbiddenException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import {
  type CreatedWorkspace,
  type CreateWorkspace,
  projectPrefixFromName,
  TRIAGE_PROJECT_NAME,
  WORKSPACE_SLUG_MAX_LENGTH,
  workspaceSlugFromName,
} from '@thrustq/shared';
import { eq, sql } from 'drizzle-orm';
import { CONFIG, type Config } from '../config/config.js';
import { type Client, Database, type Transaction } from '../database/database.js';
import { project, team, teamMember, teamStatus, user, workspace, workspaceMember } from '../database/schema.js';
import { PermissionService } from '../permission/permission.service.js';
import { changes, createWorkspaceCounter } from '../sync/change-writer.js';

/**
 * Every workspace is created under this lock, so "no workspace exists yet" (the first user, D17) and "not in a
 * workspace yet" (D13) hold for one creation at a time: two creations racing give one workspace. Accepting an
 * invitation checks D13 too and takes it as well (`InvitationAcceptService`).
 */
export const WORKSPACE_CREATION_LOCK = sql`select pg_advisory_xact_lock(hashtextextended('workspace:create', 0))`;

/** F1's invite-only state: the person may not create a workspace and has to be invited. */
export const INVITE_ONLY_MESSAGE = 'Thrustq is invite-only for now. Ask someone to invite you.';

type Eligibility = 'allowed' | 'in_workspace' | 'not_allowed';

/**
 * Creating a workspace (F1, D17, data-model.md "Plain endpoints, not mutations"). Renaming it is the
 * `workspace.rename` mutation (`sync/handlers/workspace.ts`).
 */
@Injectable()
export class WorkspaceService {
  private readonly allowlist: ReadonlySet<string>;

  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
    @Inject(CONFIG) config: Config,
  ) {
    this.allowlist = new Set(config.SIGN_IN_ALLOWLIST);
  }

  /**
   * Whether the person may create a workspace now (D13, D17): not a current member of one, and either on the
   * allowlist or the first user: none exists yet and theirs is the oldest account (data-model.md, D17). The second
   * half matters since workspaces can be deleted (#700): deleting the only one must not let every account that is
   * left make a new one on an invite-only instance.
   */
  async eligibility(client: Client, userId: string, email: string): Promise<Eligibility> {
    if (await this.permissions.currentWorkspace(client, userId)) return 'in_workspace';
    if (this.allowlist.has(email)) return 'allowed';
    const { rows } = await client.execute<{ first: boolean }>(sql`
      select not exists(select 1 from ${workspace})
        and not exists(
          select 1 from ${user} as older, ${user} as me
          where me.id = ${userId} and (older.created_at, older.id) < (me.created_at, me.id)
        ) as first`);
    return rows[0]?.first === true ? 'allowed' : 'not_allowed';
  }

  /**
   * Creates the workspace with the person as its owner, its change counter, the first team (named like the
   * workspace, the person its member) and the team's Triage project (public, D8, D21), in one transaction. Every
   * synced row is written to the change log, so the first pull delivers them.
   *
   * 409 when the person is already in a workspace or a chosen slug is taken; 403 when they may not create one.
   */
  async create(userId: string, input: CreateWorkspace): Promise<CreatedWorkspace> {
    return this.database.transaction(async (tx) => {
      await tx.execute(WORKSPACE_CREATION_LOCK);
      // Read after the lock: a workspace created by a creation that held it before is visible now.
      const [person] = await tx.select({ email: user.email }).from(user).where(eq(user.id, userId));
      // A session belongs to an existing user (the foreign key cascades), so this is only a race with a deletion.
      if (!person) throw new UnauthorizedException('Sign in to continue');
      const eligibility = await this.eligibility(tx, userId, person.email);
      if (eligibility === 'in_workspace') throw new ConflictException('You are already in a workspace');
      if (eligibility === 'not_allowed') throw new ForbiddenException(INVITE_ONLY_MESSAGE);

      const slug = input.slug ?? (await this.freeSlug(tx, workspaceSlugFromName(input.name)));
      if (input.slug && (await this.slugTaken(tx, input.slug))) {
        throw new ConflictException('This workspace address is taken');
      }
      const prefix = input.prefix ?? projectPrefixFromName(input.name);

      const [created] = await tx.insert(workspace).values({ name: input.name, slug }).returning();
      if (!created) throw new Error('The workspace was not written');
      await createWorkspaceCounter(tx, created.id);
      const [owner] = await tx
        .insert(workspaceMember)
        .values({ workspaceId: created.id, userId, role: 'owner' })
        .returning({ id: workspaceMember.id, role: workspaceMember.role });
      if (!owner) throw new Error('The owner was not written');

      // The team points at its Triage project and the project at its team: both ids first. The team's foreign key
      // to the project is deferred to the commit.
      const { rows: ids } = await tx.execute<{ team: string; project: string }>(
        sql`select uuidv7() as team, uuidv7() as project`,
      );
      const { team: teamId, project: projectId } = ids[0] ?? {};
      if (!teamId || !projectId) throw new Error('No ids for the team and its project');
      await tx
        .insert(team)
        .values({ id: teamId, workspaceId: created.id, name: input.name, defaultProjectId: projectId });
      await tx.insert(project).values({
        id: projectId,
        workspaceId: created.id,
        teamId,
        name: TRIAGE_PROJECT_NAME,
        prefix,
        access: 'public',
      });
      const [membership] = await tx.insert(teamMember).values({ teamId, userId }).returning({ id: teamMember.id });
      if (!membership) throw new Error('The team member was not written');

      // In the order of the sync entities: parents before the rows that name them.
      await changes.upsert(tx, 'workspace', created.id);
      await changes.upsert(tx, 'user', userId);
      await changes.upsert(tx, 'workspace_member', owner.id);
      await changes.upsert(tx, 'team', teamId);
      await changes.upsert(tx, 'team_member', membership.id);
      const statuses = await tx.select({ id: teamStatus.id }).from(teamStatus).where(eq(teamStatus.teamId, teamId));
      await changes.upsert(
        tx,
        'team_status',
        statuses.map((row) => row.id),
      );
      await changes.upsert(tx, 'project', projectId);

      return {
        workspace: { id: created.id, name: created.name, slug: created.slug, role: owner.role },
        team: { id: teamId, name: input.name },
        triageProject: { id: projectId, name: TRIAGE_PROJECT_NAME, prefix },
      };
    });
  }

  private async slugTaken(tx: Transaction, slug: string): Promise<boolean> {
    const [row] = await tx.select({ id: workspace.id }).from(workspace).where(eq(workspace.slug, slug));
    return row !== undefined;
  }

  /** `base`, or `base-2`, `base-3`… (shortened to fit 40 characters): the first one no workspace has. */
  private async freeSlug(tx: Transaction, base: string): Promise<string> {
    for (let n = 1; ; n++) {
      const suffix = n === 1 ? '' : `-${n}`;
      const head = base.slice(0, WORKSPACE_SLUG_MAX_LENGTH - suffix.length).replace(/-+$/, '');
      const candidate = `${head}${suffix}`;
      if (!(await this.slugTaken(tx, candidate))) return candidate;
    }
  }
}
