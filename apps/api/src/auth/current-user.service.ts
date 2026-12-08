import { Injectable } from '@nestjs/common';
import type { CurrentUser } from '@thrustq/shared';
import { eq } from 'drizzle-orm';
import { Database } from '../database/database.js';
import { user } from '../database/schema.js';
import { PermissionService } from '../permission/permission.service.js';

/** `GET /api/auth/me`: the signed-in person and their current workspace. */
@Injectable()
export class CurrentUserService {
  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
  ) {}

  /** The person `userId` and their current workspace with their role, or null when the user row is gone. */
  async find(userId: string): Promise<CurrentUser | null> {
    const db = this.database.db;
    const [person] = await db
      .select({ id: user.id, email: user.email, name: user.name })
      .from(user)
      .where(eq(user.id, userId));
    if (!person) return null;
    return { user: person, workspace: await this.permissions.currentWorkspace(db, userId) };
  }
}
