import { Injectable, NotFoundException } from '@nestjs/common';
import type { CurrentPicture } from '@thrustq/shared';
import { eq } from 'drizzle-orm';
import { Database, type Transaction } from '../database/database.js';
import { picture, user, workspace } from '../database/schema.js';
import { PermissionService } from '../permission/permission.service.js';
import { type RateLimit, RateLimiter } from '../rate-limit/rate-limiter.js';
import { changes } from '../sync/change-writer.js';
import { readPicture, type UploadedFile } from './read-picture.js';

/**
 * Pictures one person may send, avatar and logos together. Each upload writes up to 512 KiB, and a change to every
 * workspace that shows the picture, which the change log keeps.
 */
export const PICTURE_UPLOAD_LIMIT: RateLimit = { name: 'picture_upload:user', limit: 20, windowSeconds: 600 };

/**
 * Avatars and workspace logos (#700). A person sets their own avatar, an owner the workspace's logo. Each write
 * replaces the row the person or workspace points at, so there is never more than one stored per place, and tells the
 * clients through the `user` or `workspace` row. Lock order: the person's or workspace's row, then the change writer's
 * counters.
 */
@Injectable()
export class PictureService {
  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
    private readonly rateLimiter: RateLimiter,
  ) {}

  async setAvatar(userId: string, body: unknown): Promise<CurrentPicture> {
    const file = readPicture(body);
    await this.rateLimiter.enforce(PICTURE_UPLOAD_LIMIT, userId);
    return this.database.transaction((tx) => this.replaceAvatar(tx, userId, file));
  }

  /** Back to the initials. Nothing to remove is not an error. */
  async removeAvatar(userId: string): Promise<CurrentPicture> {
    return this.database.transaction((tx) => this.replaceAvatar(tx, userId, null));
  }

  async setLogo(userId: string, workspaceId: string, body: unknown): Promise<CurrentPicture> {
    await this.rateLimiter.enforce(PICTURE_UPLOAD_LIMIT, userId);
    return this.database.transaction(async (tx) => {
      // The permission first: someone who may not is told so, whatever they sent.
      await this.assertLogoOwner(tx, userId, workspaceId);
      return this.replaceLogo(tx, workspaceId, readPicture(body));
    });
  }

  async removeLogo(userId: string, workspaceId: string): Promise<CurrentPicture> {
    return this.database.transaction(async (tx) => {
      await this.assertLogoOwner(tx, userId, workspaceId);
      return this.replaceLogo(tx, workspaceId, null);
    });
  }

  /** The picture, for someone who may see it; otherwise not found, as for one that doesn't exist. */
  async read(userId: string, pictureId: string): Promise<UploadedFile> {
    return this.database.transaction(async (tx) => {
      if (!(await this.permissions.canSeePicture(tx, userId, pictureId))) throw new NotFoundException();
      const [row] = await tx
        .select({ contentType: picture.contentType, data: picture.data })
        .from(picture)
        .where(eq(picture.id, pictureId));
      if (!row) throw new NotFoundException();
      return row;
    });
  }

  /** The membership is locked, so a demotion or removal waits for the upload. */
  private async assertLogoOwner(tx: Transaction, userId: string, workspaceId: string): Promise<void> {
    await this.permissions.lockCurrentMembers(tx, workspaceId, [userId]);
    await this.permissions.assertAdmin(tx, { userId, workspaceId });
  }

  private async replaceAvatar(tx: Transaction, userId: string, file: UploadedFile | null): Promise<CurrentPicture> {
    const [current] = await tx
      .select({ pictureId: user.avatarId })
      .from(user)
      .where(eq(user.id, userId))
      .for('no key update');
    if (!current) throw new NotFoundException();
    if (!file && !current.pictureId) return { pictureId: null };

    const id = file ? await this.insert(tx, file) : null;
    await tx.update(user).set({ avatarId: id }).where(eq(user.id, userId));
    if (current.pictureId) await tx.delete(picture).where(eq(picture.id, current.pictureId));
    await changes.upsert(tx, 'user', userId);
    return { pictureId: id };
  }

  private async replaceLogo(tx: Transaction, workspaceId: string, file: UploadedFile | null): Promise<CurrentPicture> {
    const [current] = await tx
      .select({ pictureId: workspace.logoId })
      .from(workspace)
      .where(eq(workspace.id, workspaceId))
      .for('no key update');
    if (!current) throw new NotFoundException();
    if (!file && !current.pictureId) return { pictureId: null };

    const id = file ? await this.insert(tx, file) : null;
    await tx.update(workspace).set({ logoId: id }).where(eq(workspace.id, workspaceId));
    if (current.pictureId) await tx.delete(picture).where(eq(picture.id, current.pictureId));
    await changes.upsert(tx, 'workspace', workspaceId);
    return { pictureId: id };
  }

  private async insert(tx: Transaction, file: UploadedFile): Promise<string> {
    const [row] = await tx.insert(picture).values(file).returning({ id: picture.id });
    if (!row) throw new Error('The picture was not stored');
    return row.id;
  }
}
