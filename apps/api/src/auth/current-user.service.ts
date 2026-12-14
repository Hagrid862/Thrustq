import { Injectable } from '@nestjs/common';
import type { CurrentUser } from '@thrustq/shared';
import { eq } from 'drizzle-orm';
import { Database } from '../database/database.js';
import { user } from '../database/schema.js';
import { PermissionService } from '../permission/permission.service.js';
import { WorkspaceService } from '../workspace/workspace.service.js';

/** `GET /api/auth/me`: the signed-in person and their current workspace. */
@Injectable()
export class CurrentUserService {
  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
    private readonly workspaces: WorkspaceService,
  ) {}

  /**
   * The person `userId`, their current workspace with their role, and whether they may create one; null when the user
   * row is gone.
   */
  async find(userId: string): Promise<CurrentUser | null> {
    const db = this.database.db;
    const [person] = await db
      .select({ id: user.id, email: user.email, name: user.name })
      .from(user)
      .where(eq(user.id, userId));
    if (!person) return null;
    const workspace = await this.permissions.currentWorkspace(db, userId);
    const canCreateWorkspace =
      !workspace && (await this.workspaces.eligibility(db, userId, person.email)) === 'allowed';
    return { user: person, workspace, canCreateWorkspace };
  }
}
