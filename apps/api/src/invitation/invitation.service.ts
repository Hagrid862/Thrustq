import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  type CreateEmailInvitations,
  type CreateEmailInvitationsResult,
  type CreateLinkInvitation,
  type CreateLinkInvitationResult,
  emailSchema,
  INVITATION_ACCEPT_PATH,
  INVITATION_EXPIRES_IN_DAYS,
  type Invitation,
  type InvitationEmailStatus,
  type InvitationList,
  type InvitationScope,
  type ListInvitationsQuery,
} from '@thrustq/shared';
import { and, desc, eq, gt, isNull, ne, sql } from 'drizzle-orm';
import { CONFIG, type Config } from '../config/config.js';
import { Database, type Transaction } from '../database/database.js';
import {
  type Invitation as InvitationRow,
  invitation,
  type Project,
  projectMember,
  teamMember,
  user,
  workspaceMember,
} from '../database/schema.js';
import { Jobs } from '../jobs/jobs.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import { type RateLimit, RateLimiter } from '../rate-limit/rate-limiter.js';
import { createInvitationToken, hashInvitationToken } from './invitation-token.js';
import { sendInvitationEmailJob } from './send-invitation-email.job.js';

/**
 * At most this many invitations (and resends, and links) per workspace and hour, so a workspace can't be used to flood
 * inboxes through the mail provider. Counted per address, so one request of 50 addresses spends 50.
 */
export const INVITATION_LIMIT: RateLimit = { name: 'invitation:workspace', limit: 100, windowSeconds: 3600 };

/** The longest pending list. A workspace has far fewer open invitations than this. */
export const INVITATION_LIST_LIMIT = 500;

/** Where an invitation leads, resolved against the workspace. */
interface ResolvedScope {
  readonly teamId: string | null;
  readonly projectId: string | null;
  readonly project: Project | null;
}

type Placement = 'in_scope' | 'in_workspace' | 'outside';

/** The row as the API shows it: no token hash, dates as ISO strings. */
function toInvitation(row: InvitationRow): Invitation {
  return {
    id: row.id,
    kind: row.kind,
    email: row.email,
    teamId: row.teamId,
    projectId: row.projectId,
    invitedById: row.invitedById,
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}

const expiresIn = sql`now() + make_interval(days => ${INVITATION_EXPIRES_IN_DAYS})`;
const pending = [isNull(invitation.acceptedAt), isNull(invitation.revokedAt), gt(invitation.expiresAt, sql`now()`)];

/**
 * Invitations of a workspace (F2, D18). Owners only: someone who isn't a member of the workspace gets 404, a member
 * gets 403. Every method runs as the signed-in person in their current workspace (D13).
 *
 * An email invitation and its queued email are one transaction: the job exists only if the invitation committed. The
 * worker (`InvitationEmailWorker`) makes the token and sends. A link invitation gets its token at creation and shows
 * the link once.
 */
@Injectable()
export class InvitationService {
  private readonly appUrl: string;

  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
    private readonly rateLimiter: RateLimiter,
    private readonly jobs: Jobs,
    @Inject(CONFIG) config: Config,
  ) {
    this.appUrl = config.PUBLIC_APP_URL;
  }

  /** `POST /api/invitations`: one invitation per address, each answered on its own (F2). */
  async inviteByEmail(userId: string, input: CreateEmailInvitations): Promise<CreateEmailInvitationsResult> {
    const actor = await this.ownerActor(userId);
    const { emails, ...scope } = input;
    const distinct = new Set(emails.flatMap((email) => emailSchema.safeParse(email).data ?? []));
    // After the role check, so that a member can't use up the workspace's limit.
    for (let count = 0; count < distinct.size; count++)
      await this.rateLimiter.enforce(INVITATION_LIMIT, actor.workspaceId);
    return this.database.transaction((tx) => this.inviteInTransaction(tx, actor, scope, emails));
  }

  /**
   * The work of `inviteByEmail` inside the caller's transaction, owner check included, so the invitations and their
   * queued emails commit or roll back together.
   */
  async inviteInTransaction(
    tx: Transaction,
    actor: Actor,
    scope: InvitationScope,
    emails: readonly string[],
  ): Promise<CreateEmailInvitationsResult> {
    await this.permissions.assertOwner(tx, actor);
    const resolved = await this.resolveScope(tx, actor, scope);
    const results: CreateEmailInvitationsResult['results'] = [];
    const seen = new Set<string>();
    for (const raw of emails) {
      const parsed = emailSchema.safeParse(raw);
      if (!parsed.success) {
        results.push({ email: raw, status: 'invalid_email', invitation: null, inOtherWorkspace: false });
        continue;
      }
      const email = parsed.data;
      if (seen.has(email)) continue;
      seen.add(email);
      results.push(await this.inviteOne(tx, actor, resolved, email));
    }
    return { results };
  }

  /** `POST /api/invitations/link`: a link that works once. The link is in the answer and nowhere else. */
  async createLink(userId: string, input: CreateLinkInvitation): Promise<CreateLinkInvitationResult> {
    const actor = await this.ownerActor(userId);
    await this.rateLimiter.enforce(INVITATION_LIMIT, actor.workspaceId);
    const token = createInvitationToken();
    const row = await this.database.transaction(async (tx) => {
      await this.permissions.assertOwner(tx, actor);
      const scope = await this.resolveScope(tx, actor, input);
      const [created] = await tx
        .insert(invitation)
        .values({
          workspaceId: actor.workspaceId,
          teamId: scope.teamId,
          projectId: scope.projectId,
          kind: 'link',
          tokenHash: hashInvitationToken(token),
          invitedById: actor.userId,
          expiresAt: expiresIn,
        })
        .returning();
      if (!created) throw new Error('The invitation was not created');
      return created;
    });
    const link = new URL(INVITATION_ACCEPT_PATH, this.appUrl);
    // In the fragment, which browsers never send: no server, proxy or Referer header sees the token.
    link.hash = `token=${token}`;
    return { invitation: toInvitation(row), link: link.href };
  }

  /** `GET /api/invitations`: the pending invitations, of a team or project when asked, newest first. */
  async listPending(userId: string, query: ListInvitationsQuery): Promise<InvitationList> {
    const actor = await this.ownerActor(userId);
    const rows = await this.database.transaction(async (tx) => {
      // Not found for a team or project of another workspace, like every other endpoint.
      const scope = await this.resolveScope(tx, actor, query);
      return tx
        .select()
        .from(invitation)
        .where(
          and(
            eq(invitation.workspaceId, actor.workspaceId),
            ...pending,
            scope.projectId ? eq(invitation.projectId, scope.projectId) : undefined,
            scope.teamId ? eq(invitation.teamId, scope.teamId) : undefined,
          ),
        )
        .orderBy(desc(invitation.createdAt), desc(invitation.id))
        .limit(INVITATION_LIST_LIMIT);
    });
    return { invitations: rows.map(toInvitation) };
  }

  /**
   * `DELETE /api/invitations/{id}`: its link, or the one its email carries, stops working at once. Revoking twice is
   * fine; an accepted invitation can't be revoked (409); one of another workspace is not found.
   */
  async revoke(userId: string, invitationId: string): Promise<Invitation> {
    const actor = await this.ownerActor(userId);
    return this.database.transaction(async (tx) => {
      await this.permissions.assertOwner(tx, actor);
      const [row] = await tx
        .select()
        .from(invitation)
        .where(and(eq(invitation.id, invitationId), eq(invitation.workspaceId, actor.workspaceId)))
        .for('update');
      if (!row) throw new NotFoundException();
      if (row.acceptedAt) throw new ConflictException('The invitation was already accepted');
      if (row.revokedAt) return toInvitation(row);
      const [revoked] = await tx
        .update(invitation)
        .set({ revokedAt: sql`now()` })
        .where(eq(invitation.id, row.id))
        .returning();
      return toInvitation(revoked ?? row);
    });
  }

  /** The person's current workspace, if they are an owner of it. Not a member: 404. A member: 403. */
  private async ownerActor(userId: string): Promise<Actor> {
    const workspace = await this.permissions.currentWorkspace(this.database.db, userId);
    if (!workspace) throw new NotFoundException();
    const actor = { userId, workspaceId: workspace.id };
    await this.permissions.assertOwner(this.database.db, actor);
    return actor;
  }

  /** The team and project of a request, found in the actor's workspace (404 otherwise) and agreeing with each other. */
  private async resolveScope(tx: Transaction, actor: Actor, scope: InvitationScope): Promise<ResolvedScope> {
    // A team of another workspace is not found, whatever else the request says.
    const team = scope.teamId ? await this.permissions.assertCanSeeTeam(tx, actor, scope.teamId) : null;
    if (scope.projectId) {
      const project = await this.permissions.assertCanSeeProject(tx, actor, scope.projectId);
      if (team && team.id !== project.teamId) throw new BadRequestException('The project is not in that team');
      return { teamId: project.teamId, projectId: project.id, project };
    }
    return { teamId: team?.id ?? null, projectId: null, project: null };
  }

  private async inviteOne(
    tx: Transaction,
    actor: Actor,
    scope: ResolvedScope,
    email: string,
  ): Promise<CreateEmailInvitationsResult['results'][number]> {
    const none = (status: InvitationEmailStatus, inOtherWorkspace = false) => ({
      email,
      status,
      invitation: null,
      inOtherWorkspace,
    });
    const [person] = await tx.select({ id: user.id }).from(user).where(eq(user.email, email));
    let inOtherWorkspace = false;
    if (person) {
      const placement = await this.placement(tx, actor.workspaceId, scope, person.id);
      if (placement === 'in_scope') return none('already_in_scope');
      if (placement === 'in_workspace') return none('in_workspace');
      inOtherWorkspace = await this.isInOtherWorkspace(tx, actor.workspaceId, person.id);
    }

    // Parallel invitations of one address to one scope queue here, so exactly one row is left for it.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`invitation:${actor.workspaceId}:${email}:${scope.teamId}:${scope.projectId}`}, 0))`,
    );
    const sameScope = and(
      eq(invitation.workspaceId, actor.workspaceId),
      eq(invitation.kind, 'email'),
      eq(invitation.email, email),
      sql`${invitation.teamId} is not distinct from ${scope.teamId}`,
      sql`${invitation.projectId} is not distinct from ${scope.projectId}`,
      isNull(invitation.acceptedAt),
      isNull(invitation.revokedAt),
    );
    const [open] = await tx
      .select({ row: invitation, expired: sql<boolean>`${invitation.expiresAt} <= now()` })
      .from(invitation)
      .where(sameScope)
      .for('update');

    // An expired one is revoked first: it holds the address's place in the unique index until the cleanup.
    if (open?.expired) {
      await tx.update(invitation).set({ revokedAt: sql`now()` }).where(eq(invitation.id, open.row.id));
    } else if (open) {
      // Resent: seven more days, and no token until the worker makes the new one.
      const [resent] = await tx
        .update(invitation)
        .set({ expiresAt: expiresIn, tokenHash: null, invitedById: actor.userId })
        .where(eq(invitation.id, open.row.id))
        .returning();
      if (!resent) throw new Error('The invitation was not resent');
      await this.jobs.enqueue(tx, sendInvitationEmailJob, { invitationId: resent.id });
      return { email, status: 'resent', invitation: toInvitation(resent), inOtherWorkspace };
    }

    const [created] = await tx
      .insert(invitation)
      .values({
        workspaceId: actor.workspaceId,
        teamId: scope.teamId,
        projectId: scope.projectId,
        kind: 'email',
        email,
        invitedById: actor.userId,
        expiresAt: expiresIn,
      })
      .returning();
    if (!created) throw new Error('The invitation was not created');
    await this.jobs.enqueue(tx, sendInvitationEmailJob, { invitationId: created.id });
    return { email, status: 'invited', invitation: toInvitation(created), inOtherWorkspace };
  }

  /** Where a person stands relative to the scope: already there, in the workspace only, or not in it. */
  private async placement(
    tx: Transaction,
    workspaceId: string,
    scope: ResolvedScope,
    userId: string,
  ): Promise<Placement> {
    const [member] = await tx
      .select({ role: workspaceMember.role })
      .from(workspaceMember)
      .where(
        and(
          eq(workspaceMember.workspaceId, workspaceId),
          eq(workspaceMember.userId, userId),
          isNull(workspaceMember.removedAt),
        ),
      );
    if (!member) return 'outside';
    // Owners are in every team and project.
    if (member.role === 'owner' || !scope.teamId) return 'in_scope';

    const [inTeam] = await tx
      .select({ id: teamMember.id })
      .from(teamMember)
      .where(and(eq(teamMember.teamId, scope.teamId), eq(teamMember.userId, userId)));
    if (!inTeam) return 'in_workspace';
    if (!scope.project || scope.project.access === 'public') return 'in_scope';

    const [inProject] = await tx
      .select({ id: projectMember.id })
      .from(projectMember)
      .where(and(eq(projectMember.projectId, scope.project.id), eq(projectMember.userId, userId)));
    return inProject ? 'in_scope' : 'in_workspace';
  }

  private async isInOtherWorkspace(tx: Transaction, workspaceId: string, userId: string): Promise<boolean> {
    const [other] = await tx
      .select({ id: workspaceMember.id })
      .from(workspaceMember)
      .where(
        and(
          eq(workspaceMember.userId, userId),
          ne(workspaceMember.workspaceId, workspaceId),
          isNull(workspaceMember.removedAt),
        ),
      )
      .limit(1);
    return other !== undefined;
  }
}
