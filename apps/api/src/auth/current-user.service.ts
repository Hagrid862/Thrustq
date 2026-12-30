import { Injectable } from '@nestjs/common';
import type { CurrentUser } from '@thrustq/shared';
import { eq } from 'drizzle-orm';
import { Database } from '../database/database.js';
import { user } from '../database/schema.js';
import { PermissionService } from '../permission/permission.service.js';
import { WorkspaceService } from '../workspace/workspace.service.js';

/** `GET /api/auth/me`: the signed-in person and their workspaces. */
@Injectable()
export class CurrentUserService {
  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
    private readonly workspaces: WorkspaceService,
  ) {}

  /**
   * The person `userId`, the workspaces they are in with their role in each, and whether they may create one; null when
   * the user row is gone. `tokenWorkspaceId`: the request came with an API token, which sees only the one workspace it
   * reaches (null: none) and creates none (#716).
   */
  async find(userId: string, tokenWorkspaceId?: string | null): Promise<CurrentUser | null> {
    const db = this.database.db;
    const [person] = await db
      .select({ id: user.id, email: user.email, name: user.name })
      .from(user)
      .where(eq(user.id, userId));
    if (!person) return null;
    const all = await this.permissions.memberships(db, userId);
    const forToken = tokenWorkspaceId !== undefined;
    const workspaces = forToken ? all.filter((workspace) => workspace.id === tokenWorkspaceId) : all;
    const [first] = workspaces;
    return {
      user: person,
      workspace: first ? { id: first.id, name: first.name, slug: first.slug, role: first.role } : null,
      workspaces,
      canCreateWorkspace: !forToken && (await this.workspaces.mayCreate(db, userId, person.email)),
    };
  }
}
