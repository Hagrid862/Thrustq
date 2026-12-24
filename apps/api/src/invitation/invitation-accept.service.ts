import { Injectable, Logger, NotFoundException, UnauthorizedException } from '@nestjs/common';
import type { AcceptInvitationResult, InvitationDetails, InvitationLookupResult, WorkspaceRole } from '@thrustq/shared';
import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { ipRateLimitSubject } from '../common/client-ip.js';
import { RateLimitedException } from '../common/errors.js';
import { type Client, Database, type Transaction } from '../database/database.js';
import {
  invitation,
  project,
  projectMember,
  team,
  teamMember,
  user,
  workspace,
  workspaceMember,
} from '../database/schema.js';
import { madeBeforeRemovalOf, senderMayInvite } from '../permission/invitation-sender.js';
import { PermissionService } from '../permission/permission.service.js';
import { type RateLimit, RateLimiter } from '../rate-limit/rate-limiter.js';
import { changes } from '../sync/change-writer.js';
import { resendHiddenFromGuests } from '../sync/handlers/workspace-member.js';
import { WORKSPACE_CREATION_LOCK } from '../workspace/workspace.service.js';
import { closeLinksMadeBeforeRemoval, lockForInvitationRevocation, lockForInvitationUse } from './invitation-access.js';
import { hashInvitationToken } from './invitation-token.js';

/**
 * At most this many lookups per client IP and ten minutes. A token is 256 random bits, so guessing one is hopeless;
 * the limit keeps an unauthenticated endpoint from being a free way to load the database.
 */
export const INVITATION_LOOKUP_LIMIT: RateLimit = { name: 'invitation_lookup:ip', limit: 60, windowSeconds: 600 };

type Refusal = 'used' | 'revoked' | 'expired';
type Declined = Refusal | 'wrong_account' | 'blocked';

/** Why a pending invitation is not for this person: `revoked` is a link that a removal closed to them. */
type DeclinedPerson = 'wrong_account' | 'blocked' | 'revoked';

/** Thrown inside the accept transaction to roll it back, the invitation's use included, with the answer to give. */
class Declination extends Error {
  constructor(readonly status: Declined) {
    super(status);
  }
}

const inviter = alias(user, 'inviter');

/** The invitation of a token, with what the person is shown. */
async function findByToken(client: Client, token: string) {
  const [found] = await client
    .select({
      row: invitation,
      expired: sql<boolean>`${invitation.expiresAt} <= now()`,
      senderHolds: sql<boolean>`${senderMayInvite}`,
      workspace: { id: workspace.id, name: workspace.name, slug: workspace.slug },
      teamName: team.name,
      project: { id: project.id, name: project.name, prefix: project.prefix },
      inviter: { name: inviter.name, email: inviter.email },
    })
    .from(invitation)
    .innerJoin(workspace, eq(workspace.id, invitation.workspaceId))
    .innerJoin(inviter, eq(inviter.id, invitation.invitedById))
    .leftJoin(team, eq(team.id, invitation.teamId))
    .leftJoin(project, eq(project.id, invitation.projectId))
    .where(eq(invitation.tokenHash, hashInvitationToken(token)));
  return found ?? null;
}

type Found = NonNullable<Awaited<ReturnType<typeof findByToken>>>;

/**
 * Why an invitation can no longer be accepted, or null when it still can. Used wins over revoked, revoked over expired.
 * One whose sender could not send it any more counts as revoked.
 */
function refusalOf({ row, expired, senderHolds }: Found): Refusal | null {
  if (row.acceptedAt) return 'used';
  if (row.revokedAt || !senderHolds) return 'revoked';
  return expired ? 'expired' : null;
}

/** `n***@example.com`: enough to tell which address, without giving it to whoever holds the token. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '***';
  return `${email.slice(0, 1)}***${email.slice(at)}`;
}

function detailsOf(found: Found): InvitationDetails {
  const { row } = found;
  return {
    kind: row.kind,
    workspace: found.workspace,
    role: row.role,
    team: row.teamId && found.teamName ? { id: row.teamId, name: found.teamName } : null,
    project: found.project,
    invitedBy: found.inviter,
    emailHint: row.email ? maskEmail(row.email) : null,
    expiresAt: row.expiresAt.toISOString(),
  };
}

/**
 * Looking up and accepting an invitation by its token (F3, D18, D19). Plain endpoints: the person has no local copy
 * of the workspace yet, and invitations don't sync.
 *
 * Accepting uses the invitation up with one conditional update (`accepted_at is null and revoked_at is null and
 * expires_at > now()`), so of any number of parallel accepts of one link exactly one gets the membership; the others
 * find nothing to update and answer `used`. The update comes first and the checks that may still refuse (D19) after
 * it: a refusal rolls the transaction back, and the invitation stays pending for the person it is meant for.
 *
 * Lock order: the workspace's invitation lock (`invitation-access.ts`): shared, so no removal or demotion runs
 * meanwhile, and exclusive for a former member, who closes other links as they join. Then the invitation row (the
 * update), the project row, the workspace creation lock, the membership rows,
 * then the change counter. Creating a workspace takes the same creation lock, so "in no workspace yet" (D13) holds
 * for one of them at a time.
 */
@Injectable()
export class InvitationAcceptService {
  private readonly logger = new Logger(InvitationAcceptService.name);

  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
    private readonly rateLimiter: RateLimiter,
  ) {}

  /**
   * `POST /api/invitations/lookup`: what the token's invitation is and what could be done with it. Public. With a
   * signed-in person it also says `wrong_account` and `blocked`, so the page can show them before Accept.
   */
  async lookup(
    token: string,
    context: { ip: string | undefined; userId: string | null },
  ): Promise<InvitationLookupResult> {
    const limited = await this.rateLimiter.hit(
      INVITATION_LOOKUP_LIMIT,
      context.ip === undefined ? 'unknown' : ipRateLimitSubject(context.ip),
    );
    if (!limited.allowed) throw new RateLimitedException(limited.retryAfterSeconds);

    const found = await findByToken(this.database.db, token);
    if (!found) throw new NotFoundException();
    const refusal = refusalOf(found);
    if (refusal) return { status: refusal };
    const invitationDetails = detailsOf(found);
    if (context.userId) {
      const declined = await this.declinedFor(this.database.db, found, context.userId);
      if (declined === 'wrong_account') return { status: 'wrong_account', invitation: invitationDetails };
      if (declined === 'blocked') return { status: 'blocked', invitation: invitationDetails };
      if (declined === 'revoked') return { status: 'revoked' };
    }
    return { status: 'pending', invitation: invitationDetails };
  }

  /**
   * `POST /api/invitations/accept`: the signed-in person joins the workspace, and the team and project of the
   * invitation. Every answer for a token that exists is 200 and says what happened (F3); an unknown token is 404.
   *
   * Someone already in the workspace, team or project is fine: the missing memberships are added and the invitation
   * is used. A current member's role is never changed: an owner stays one, and a member is not made an owner this way.
   * A new or former member gets the invitation's role (#700).
   */
  async accept(userId: string, token: string): Promise<AcceptInvitationResult> {
    let result: AcceptInvitationResult;
    try {
      result = await this.database.transaction((tx) => this.acceptInTransaction(tx, userId, token));
    } catch (error) {
      if (!(error instanceof Declination)) throw error;
      result = { status: error.status };
    }
    // The answer only: no token, address or id.
    this.logger.log({ event: 'invitation_accept', status: result.status });
    return result;
  }

  private async acceptInTransaction(tx: Transaction, userId: string, token: string): Promise<AcceptInvitationResult> {
    const seen = await findByToken(tx, token);
    if (!seen) throw new NotFoundException();
    // A former member's accept may close other links to them (`join`), so it runs alone, as a removal does.
    const lock = (await this.isFormerMember(tx, seen.row.workspaceId, userId))
      ? lockForInvitationRevocation
      : lockForInvitationUse;
    await lock(tx, seen.row.workspaceId);
    // Read again: a removal or a demotion that held the lock before has committed, and none can start now.
    const found = await findByToken(tx, token);
    if (!found) throw new NotFoundException();
    const refusal = refusalOf(found);
    if (refusal) throw new Declination(refusal);
    // Before the update, so a refusal that is already certain takes no row lock. Asked again below, under the lock.
    const declined = await this.declinedFor(tx, found, userId);
    if (declined) throw new Declination(declined);

    const [used] = await tx
      .update(invitation)
      .set({ acceptedAt: sql`now()`, acceptedById: userId })
      .where(
        and(
          eq(invitation.id, found.row.id),
          isNull(invitation.acceptedAt),
          isNull(invitation.revokedAt),
          sql`${invitation.expiresAt} > now()`,
        ),
      )
      .returning({
        workspaceId: invitation.workspaceId,
        teamId: invitation.teamId,
        projectId: invitation.projectId,
        role: invitation.role,
      });
    if (!used) {
      // Another accept, a revocation or the clock got there first: what the row says now is the answer.
      const now = await findByToken(tx, token);
      throw new Declination((now && refusalOf(now)) ?? 'used');
    }

    // The invited project, locked as `project_member.add` does: a removal from its team waits for this.
    if (used.projectId) {
      await tx.select({ id: project.id }).from(project).where(eq(project.id, used.projectId)).for('no key update');
    }
    await tx.execute(WORKSPACE_CREATION_LOCK);
    // Read after the lock: a membership or a workspace of a transaction that held it before is visible now.
    if (await this.permissions.isInOtherWorkspace(tx, used.workspaceId, userId)) throw new Declination('blocked');

    const landing = await this.join(tx, userId, used);
    return {
      status: 'accepted',
      workspace: found.workspace,
      teamId: used.teamId,
      projectId: landing,
    };
  }

  /** Why this person can't use a pending invitation, or null. */
  private async declinedFor(client: Client, found: Found, userId: string): Promise<DeclinedPerson | null> {
    const [person] = await client.select({ email: user.email }).from(user).where(eq(user.id, userId));
    // A session belongs to an existing user (the foreign key cascades), so this is only a race with a deletion.
    if (!person) throw new UnauthorizedException('Sign in to continue');
    // D18: an email invitation works only for the address it was sent to.
    if (found.row.kind === 'email' && found.row.email !== person.email) return 'wrong_account';
    // A link has no address a removal could take back, so the removal closes it to the person (`invitation-access.ts`).
    // While they are still out, when the link was made says it too: that holds for a removal that closed nothing.
    if (found.row.kind === 'link') {
      const closed = found.row.excludedUserIds.includes(userId);
      if (closed || (await this.madeBeforeRemoval(client, found.row.id, userId))) return 'revoked';
    }
    // D19: one workspace per person (D13); leave it first.
    if (await this.permissions.isInOtherWorkspace(client, found.row.workspaceId, userId)) return 'blocked';
    return null;
  }

  private async madeBeforeRemoval(client: Client, invitationId: string, userId: string): Promise<boolean> {
    const [row] = await client
      .select({ id: invitation.id })
      .from(invitation)
      .where(and(eq(invitation.id, invitationId), madeBeforeRemovalOf(userId)));
    return row !== undefined;
  }

  private async isFormerMember(client: Client, workspaceId: string, userId: string): Promise<boolean> {
    const [row] = await client
      .select({ id: workspaceMember.id })
      .from(workspaceMember)
      .where(
        and(
          eq(workspaceMember.workspaceId, workspaceId),
          eq(workspaceMember.userId, userId),
          isNotNull(workspaceMember.removedAt),
        ),
      );
    return row !== undefined;
  }

  /**
   * Makes the person a member of the workspace (a former member again), of the team and, for a private project, of
   * the project (a public one has no member list, D20). What is there already stays as it is. Writes the changes of
   * what was added, parents first, as workspace creation does. Returns the project to land on (F3 step 4).
   */
  private async join(
    tx: Transaction,
    userId: string,
    scope: { workspaceId: string; teamId: string | null; projectId: string | null; role: WorkspaceRole },
  ): Promise<string | null> {
    const [existing] = await tx
      .select()
      .from(workspaceMember)
      .where(and(eq(workspaceMember.workspaceId, scope.workspaceId), eq(workspaceMember.userId, userId)))
      .for('update');
    let joinedId: string | null = null;
    // The role they have once this is done: the invitation's for a new or former member, else their own.
    const role = existing && !existing.removedAt ? existing.role : scope.role;
    let wasGuest = false;
    if (!existing) {
      const [created] = await tx
        .insert(workspaceMember)
        .values({ workspaceId: scope.workspaceId, userId, role: scope.role })
        .returning({ id: workspaceMember.id });
      joinedId = created?.id ?? null;
      if (!joinedId) throw new Error('The workspace member was not written');
    } else if (existing.removedAt) {
      // Joining again clears `removed_at` on the same row. Their old role doesn't come back: the invitation's does.
      // First, while `removed_at` still says which links were made before the removal.
      await closeLinksMadeBeforeRemoval(tx, scope.workspaceId, userId);
      wasGuest = existing.role === 'guest' && scope.role !== 'guest';
      await tx
        .update(workspaceMember)
        .set({ removedAt: null, role: scope.role })
        .where(eq(workspaceMember.id, existing.id));
      joinedId = existing.id;
    }

    // A sub-team's parent too, for anyone but a guest (docs/architecture/permissions.md). The sender sees both
    // (`senderMayInvite`).
    let teamIds: string[] = [];
    if (scope.teamId) {
      const [invitedTo] = await tx.select({ parentId: team.parentId }).from(team).where(eq(team.id, scope.teamId));
      teamIds = invitedTo?.parentId && role !== 'guest' ? [scope.teamId, invitedTo.parentId] : [scope.teamId];
    }
    const teamMembers =
      teamIds.length === 0
        ? []
        : await tx
            .insert(teamMember)
            .values(teamIds.map((teamId) => ({ teamId, userId })))
            .onConflictDoNothing({ target: [teamMember.teamId, teamMember.userId] })
            .returning({ id: teamMember.id });

    let landing: string | null = null;
    let projectMembers: { id: string }[] = [];
    if (scope.projectId) {
      const [invited] = await tx.select().from(project).where(eq(project.id, scope.projectId));
      if (!invited) throw new Error('The invited project does not exist');
      landing = invited.id;
      if (invited.access === 'private') {
        projectMembers = await tx
          .insert(projectMember)
          .values({ projectId: invited.id, userId })
          .onConflictDoNothing({ target: [projectMember.projectId, projectMember.userId] })
          .returning({ id: projectMember.id });
      }
    } else if (scope.teamId) {
      // The team's Triage project is always public (D21), so a team member can open it.
      const [invitedTeam] = await tx
        .select({ defaultProjectId: team.defaultProjectId })
        .from(team)
        .where(eq(team.id, scope.teamId));
      landing = invitedTeam?.defaultProjectId ?? null;
    }

    if (joinedId) {
      await changes.upsert(tx, 'user', userId);
      await changes.upsert(tx, 'workspace_member', joinedId);
    }
    if (teamMembers.length > 0) {
      await changes.upsert(
        tx,
        'team_member',
        teamMembers.map((row) => row.id),
      );
    }
    // A former guest who comes back as more gets the rows a guest is not sent.
    if (wasGuest) await resendHiddenFromGuests(tx, scope.workspaceId);
    if (projectMembers.length > 0) {
      await changes.upsert(
        tx,
        'project_member',
        projectMembers.map((row) => row.id),
      );
    }
    return landing;
  }
}
