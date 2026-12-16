import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { ProjectAccessImpact, ProjectAccessImpactRequest, ProjectMemberRemovalImpact } from '@thrustq/shared';
import { eq } from 'drizzle-orm';
import { CLOCK, type Clock } from '../common/clock.js';
import { Database } from '../database/database.js';
import { issue } from '../database/schema.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import { countLostAccess } from '../sync/handlers/lost-access.js';
import { changeAccess } from '../sync/handlers/project.js';
import { deleteProjectMember, lockPrivateProject } from '../sync/handlers/project-member.js';
import { MutationRejection } from '../sync/mutation.js';

/** Thrown to roll back a dry run's transaction with its answer. */
class DryRun extends Error {
  constructor(readonly impact: ProjectAccessImpact | ProjectMemberRemovalImpact) {
    super('dry run');
  }
}

/** The plain project endpoints. Changing a project goes through the sync mutations (`sync/handlers/project.ts`). */
@Injectable()
export class ProjectService {
  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /**
   * What `project.set_access` with `request` would do now (F5's confirm dialog). The change runs in a transaction that
   * is rolled back: the same checks and rows as the mutation (`changeAccess`), then the same D9 rule counts the issues
   * it would unassign, so the dry run and the mutation agree by construction.
   *
   * The checks of the mutation, as HTTP answers: the project visible to the person (else 404, like a project that
   * doesn't exist), then the role (a member who sees it gets 403), then 409 for the Triage project (D21) and 400 for a
   * `member_ids` entry who isn't in the team. The workspace is the person's current one (D13).
   */
  async accessImpact(
    userId: string,
    projectId: string,
    request: ProjectAccessImpactRequest,
  ): Promise<ProjectAccessImpact> {
    const workspace = await this.permissions.currentWorkspace(this.database.db, userId);
    if (!workspace) throw new NotFoundException();
    const actor: Actor = { userId, workspaceId: workspace.id };
    try {
      await this.database.transaction(async (tx) => {
        const done = await changeAccess(
          { tx, actor, permissions: this.permissions, now: this.clock.now() },
          projectId,
          request,
        );
        throw new DryRun({
          lostAccessUserIds: [...done.lostAccessUserIds],
          unassignedIssues: done.changed ? await countLostAccess(tx, eq(issue.projectId, projectId)) : 0,
        });
      });
    } catch (error) {
      if (error instanceof DryRun) return error.impact as ProjectAccessImpact;
      if (error instanceof MutationRejection) {
        if (error.code === 'triage_project') throw new ConflictException(error.message);
        if (error.code === 'membership_invalid') throw new BadRequestException(error.message);
      }
      throw error;
    }
    throw new Error('The dry run did not roll back');
  }

  /**
   * What removing `memberId` from the project would do now (F15's confirm dialog). The removal runs in a transaction
   * that is rolled back: the same checks and delete as the mutation (`lockPrivateProject`, `deleteProjectMember`),
   * then the same D9 rule counts the issues it would unassign, so the dry run and the removal agree by construction.
   *
   * The checks of the mutation, as HTTP answers: the project visible to the person (else 404, like a project that
   * doesn't exist), then the role (a member who sees it gets 403), then 409 for a public project, which has no member
   * list (D20, the Triage project too). Someone who isn't a member counts zero, as the mutation does nothing for them.
   * The workspace is the person's current one (D13).
   */
  async removalImpact(userId: string, projectId: string, memberId: string): Promise<ProjectMemberRemovalImpact> {
    const workspace = await this.permissions.currentWorkspace(this.database.db, userId);
    if (!workspace) throw new NotFoundException();
    const actor: Actor = { userId, workspaceId: workspace.id };
    try {
      await this.database.transaction(async (tx) => {
        await lockPrivateProject({ tx, actor, permissions: this.permissions }, projectId);
        const removed = await deleteProjectMember(tx, projectId, memberId);
        throw new DryRun({
          unassignedIssues: removed.length > 0 ? await countLostAccess(tx, eq(issue.projectId, projectId)) : 0,
        });
      });
    } catch (error) {
      if (error instanceof DryRun) return error.impact as ProjectMemberRemovalImpact;
      if (error instanceof MutationRejection && error.code === 'membership_invalid') {
        throw new ConflictException(error.message);
      }
      throw error;
    }
    throw new Error('The dry run did not roll back');
  }
}
