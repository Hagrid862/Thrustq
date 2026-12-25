import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  type CreateEmailInvitations,
  type CreateEmailInvitationsResult,
  type CreateLinkInvitation,
  type CreateLinkInvitationResult,
  canManageRole,
  emailSchema,
  INVITATION_ACCEPT_PATH,
  INVITATION_EXPIRES_IN_DAYS,
  type Invitation,
  type InvitationEmailStatus,
  type InvitationList,
  type InvitationScope,
  type ListInvitationsQuery,
  type WorkspaceRole,
} from '@thrustq/shared';
import { and, desc, eq, gt, isNull, ne, or, sql } from 'drizzle-orm';
import { CONFIG, type Config } from '../config/config.js';
import { Database, type Transaction } from '../database/database.js';
import { type Invitation as InvitationRow, invitation, type Project, user } from '../database/schema.js';
import { Jobs } from '../jobs/jobs.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import { projectVisibleTo, teamVisibleTo } from '../permission/visibility.js';
import { type RateLimit, RateLimiter } from '../rate-limit/rate-limiter.js';
import { lockForInvitationUse } from './invitation-access.js';
import { createInvitationToken, hashInvitationToken } from './invitation-token.js';
import { sendInvitationEmailJob } from './send-invitation-email.job.js';

/**
 * At most this many invitations (and resends, and links) per workspace and hour, so a workspace can't be used to flood
 * inboxes through the mail provider. Counted per address, so one request of 50 addresses spends 50.
 */
export const INVITATION_LIMIT: RateLimit = { name: 'invitation:workspace', limit: 100, windowSeconds: 3600 };

/** The longest pending list. A workspace has far fewer open invitations than this. */
export const INVITATION_LIST_LIMIT = 500;

/** The invitations to a team and project `userId` sees, or to none. An owner sees all of them. */
const visibleInvitation = (userId: string) =>
  and(
    or(isNull(invitation.teamId), teamVisibleTo(userId, invitation.teamId)),
    or(isNull(invitation.projectId), projectVisibleTo(userId, invitation.projectId)),
  );

/** Where an invitation leads, resolved against the workspace. */
interface ResolvedScope {
  readonly teamId: string | null;
  readonly projectId: string | null;
  readonly project: Project | null;
}

/** The row as the API shows it: no token hash, dates as ISO strings. */
function toInvitation(row: InvitationRow): Invitation {
  return {
    id: row.id,
    kind: row.kind,
    email: row.email,
    role: row.role,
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
 * Invitations of a workspace (F2, D18). Owners and admins: someone who isn't a member of the workspace gets 404, a
 * member or guest gets 403. An admin never invites or revokes an owner, and sees and sends only invitations to scopes
 * they see (docs/architecture/permissions.md). Every method runs as the signed-in person in one workspace: the one named
 * (`workspace_id`, which may be left out by someone in just one), or the invitation's own for `revoke`.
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
  async inviteByEmail(
    userId: string,
    workspaceId: string | undefined,
    input: CreateEmailInvitations,
  ): Promise<CreateEmailInvitationsResult> {
    const actor = await this.adminActor(userId, workspaceId);
    const { emails, role, ...scope } = input;
    const distinct = new Set(emails.flatMap((email) => emailSchema.safeParse(email).data ?? []));
    // After the role check, so that a member can't use up the workspace's limit.
    for (let count = 0; count < distinct.size; count++)
      await this.rateLimiter.enforce(INVITATION_LIMIT, actor.workspaceId);
    return this.database.transaction((tx) => this.inviteInTransaction(tx, actor, scope, emails, role));
  }

  /**
   * The work of `inviteByEmail` inside the caller's transaction, role check included, so the invitations and their
   * queued emails commit or roll back together.
   */
  async inviteInTransaction(
    tx: Transaction,
    actor: Actor,
    scope: InvitationScope,
    emails: readonly string[],
    role?: WorkspaceRole,
  ): Promise<CreateEmailInvitationsResult> {
    // Before the role check, so that it can't go stale: a demotion waits, or has committed.
    await lockForInvitationUse(tx, actor.workspaceId);
    const sender = await this.permissions.assertAdmin(tx, actor);
    const resolved = await this.resolveScope(tx, actor, scope);
    if (role !== undefined) this.assertMayGrant(sender.role, role);
    await this.assertSeesParent(tx, actor, resolved);
    const parsed = emails.map((raw) => ({ raw, result: emailSchema.safeParse(raw) }));

    // Parallel invitations of one address to one scope queue on its lock, so exactly one row is left for it. All the
    // locks are taken first, in one order, so two requests with the same addresses in another order can't wait for
    // each other (a deadlock); the addresses are then handled in the order sent.
    const keys = new Set(
      parsed.flatMap(({ result }) =>
        result.success
          ? [`invitation:${actor.workspaceId}:${result.data}:${resolved.teamId}:${resolved.projectId}`]
          : [],
      ),
    );
    for (const key of [...keys].sort()) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
    }

    const results: CreateEmailInvitationsResult['results'] = [];
    const seen = new Set<string>();
    for (const { raw, result } of parsed) {
      if (!result.success) {
        results.push({ email: raw, status: 'invalid_email', invitation: null });
        continue;
      }
      if (seen.has(result.data)) continue;
      seen.add(result.data);
      results.push(await this.inviteOne(tx, sender, actor, resolved, result.data, role));
    }
    return { results };
  }

  /**
   * `POST /api/invitations/link`: a link for one person. The link is in the answer and nowhere else. Accepting it
   * (`InvitationAcceptService`) uses it up with one conditional update; before that, sign-in only checks that it is
   * pending, so a second person can still create an account with it, but only the first one gets the membership.
   */
  async createLink(
    userId: string,
    workspaceId: string | undefined,
    input: CreateLinkInvitation,
  ): Promise<CreateLinkInvitationResult> {
    const actor = await this.adminActor(userId, workspaceId);
    await this.rateLimiter.enforce(INVITATION_LIMIT, actor.workspaceId);
    const token = createInvitationToken();
    const row = await this.database.transaction(async (tx) => {
      await lockForInvitationUse(tx, actor.workspaceId);
      await this.permissions.assertAdmin(tx, actor);
      const scope = await this.resolveScope(tx, actor, input);
      await this.assertSeesParent(tx, actor, scope);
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
    const actor = await this.adminActor(userId, query.workspace_id);
    const rows = await this.database.transaction(async (tx) => {
      const { role } = await this.permissions.assertAdmin(tx, actor);
      // Not found for a team or project of another workspace, like every other endpoint.
      const scope = await this.resolveScope(tx, actor, query);
      return tx
        .select()
        .from(invitation)
        .where(
          and(
            eq(invitation.workspaceId, actor.workspaceId),
            ...pending,
            visibleInvitation(actor.userId),
            // Owner invitations are the owners' alone.
            role === 'owner' ? undefined : ne(invitation.role, 'owner'),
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
   * fine; an accepted invitation can't be revoked (409); one of another workspace, or to a team or project the caller
   * can't see, is not found; an admin can't revoke an owner invitation (403).
   */
  async revoke(userId: string, invitationId: string): Promise<Invitation> {
    const actor = await this.permissions.actorOfRow(this.database.db, userId, 'invitation', invitationId);
    await this.permissions.assertAdmin(this.database.db, actor);
    return this.database.transaction(async (tx) => {
      const sender = await this.permissions.assertAdmin(tx, actor);
      const [row] = await tx
        .select()
        .from(invitation)
        .where(
          and(
            eq(invitation.id, invitationId),
            eq(invitation.workspaceId, actor.workspaceId),
            visibleInvitation(actor.userId),
          ),
        )
        .for('update');
      if (!row) throw new NotFoundException();
      this.assertMayGrant(sender.role, row.role);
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

  /** Accepting a sub-team's invitation joins its parent too, so only someone who sees the parent may send one. */
  private async assertSeesParent(tx: Transaction, actor: Actor, scope: ResolvedScope): Promise<void> {
    if (!scope.teamId) return;
    const target = await this.permissions.assertCanSeeTeam(tx, actor, scope.teamId);
    if (target.parentId && !(await this.permissions.canSeeTeam(tx, actor, target.parentId))) {
      throw new ForbiddenException('Only someone who can see the parent team can invite to this one');
    }
  }

  private assertMayGrant(sender: WorkspaceRole, role: WorkspaceRole): void {
    if (!canManageRole(sender, role)) throw new ForbiddenException('Only an owner can invite an owner');
  }

  /** The person in the workspace named, if they are an owner or admin of it. Not a member: 404. Otherwise 403. */
  private async adminActor(userId: string, workspaceId: string | undefined): Promise<Actor> {
    const actor = await this.permissions.actingWorkspace(this.database.db, userId, workspaceId);
    await this.permissions.assertAdmin(this.database.db, actor);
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
    sender: { role: WorkspaceRole },
    actor: Actor,
    scope: ResolvedScope,
    email: string,
    role: WorkspaceRole | undefined,
  ): Promise<CreateEmailInvitationsResult['results'][number]> {
    const none = (status: InvitationEmailStatus) => ({ email, status, invitation: null });
    const [person] = await tx.select({ id: user.id }).from(user).where(eq(user.email, email));
    if (person) {
      const placement = await this.permissions.placementIn(tx, actor.workspaceId, person.id, scope);
      if (placement === 'in_scope') return none('already_in_scope');
      if (placement === 'in_workspace') return none('in_workspace');
    }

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

    // An admin must not touch a pending owner invitation: resending it, with any role, would make them its sender and
    // end the link the owner sent. The role it gives stays unless this names another, so that one is checked too.
    if (open && !open.expired) this.assertMayGrant(sender.role, open.row.role);
    const granted = role ?? open?.row.role ?? 'member';
    this.assertMayGrant(sender.role, granted);
    if (granted === 'guest' && scope.teamId === null) {
      throw new BadRequestException('Invite a guest to a team or a project');
    }

    // An expired one is revoked first: it holds the address's place in the unique index until the cleanup.
    if (open?.expired) {
      await tx.update(invitation).set({ revokedAt: sql`now()` }).where(eq(invitation.id, open.row.id));
    } else if (open) {
      // Resent: seven more days, and no token until the worker makes the new one.
      const [resent] = await tx
        .update(invitation)
        .set({ expiresAt: expiresIn, tokenHash: null, invitedById: actor.userId, role: granted })
        .where(eq(invitation.id, open.row.id))
        .returning();
      if (!resent) throw new Error('The invitation was not resent');
      await this.jobs.enqueue(tx, sendInvitationEmailJob, { invitationId: resent.id });
      return { email, status: 'resent', invitation: toInvitation(resent) };
    }

    const [created] = await tx
      .insert(invitation)
      .values({
        workspaceId: actor.workspaceId,
        teamId: scope.teamId,
        projectId: scope.projectId,
        kind: 'email',
        email,
        // An expired one that is sent again keeps its role too.
        role: granted,
        invitedById: actor.userId,
        expiresAt: expiresIn,
      })
      .returning();
    if (!created) throw new Error('The invitation was not created');
    await this.jobs.enqueue(tx, sendInvitationEmailJob, { invitationId: created.id });
    return { email, status: 'invited', invitation: toInvitation(created) };
  }
}
