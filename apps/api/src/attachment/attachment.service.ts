import { ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ATTACHMENT_MAX_BYTES, type Attachment, isWorkspaceAdmin } from '@thrustq/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Request } from 'express';
import { errorForLog } from '../common/error-for-log.js';
import { CONFIG, type Config } from '../config/config.js';
import { type Client, Database, type Transaction } from '../database/database.js';
import {
  type AttachmentRow,
  type AttachmentStorageKind,
  attachment,
  attachmentTrash,
  document,
  issue,
  project,
} from '../database/schema.js';
import { findVisibleDocument } from '../document/document-rows.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import { type RateLimit, RateLimiter } from '../rate-limit/rate-limiter.js';
import { AttachmentStorage } from './attachment-storage.js';
import { contentTypeOf, fileName } from './read-file.js';
import { readBody, refuseFile, UploadGate } from './upload-gate.js';

/** Files one person may send in ten minutes. */
export const ATTACHMENT_UPLOAD_LIMIT: RateLimit = { name: 'attachment_upload:user', limit: 60, windowSeconds: 600 };

/**
 * The most one person may keep in a workspace for issues that aren't made yet. Nobody else sees those files, so without
 * this one member could fill the workspace with bytes no owner can find, for the week until they are removed.
 */
export const UNCLAIMED_MAX_BYTES = 100 * 1024 * 1024;

/**
 * A further check on the workspace a file is in, before anything is done there: what holds an API token to its own
 * workspace and write rate. A browser session passes `admitAll`.
 */
export type Admit = (workspaceId: string) => Promise<void>;

const admitAll: Admit = () => Promise.resolve();

type NewFile = Pick<AttachmentRow, 'id' | 'name' | 'contentType' | 'size' | 'storage'>;

/** Where a new file goes: on an issue or a document, or, for one that isn't made yet, only in a workspace. */
export type UploadTarget = { issueId: string } | { documentId: string } | { workspaceId: string };

/** What a file's row says of where it is. All three: null for a file that waits for its issue or document. */
type FilePlace = { workspaceId: string; issueId: string | null; documentId: string | null };

/**
 * Attached files (#701; data-model.md, `attachment`). A file belongs to one issue or one document (#710): whoever may
 * see that may read it, checked on every read, and whoever may comment there may add one. A link in a text decides
 * nothing. A file uploaded before its issue or document exists is its uploader's alone until the one that links to it
 * claims it (`claim.ts`).
 */
@Injectable()
export class AttachmentService {
  private readonly logger = new Logger(AttachmentService.name);
  private readonly workspaceLimit: number;

  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
    private readonly rateLimiter: RateLimiter,
    private readonly storage: AttachmentStorage,
    private readonly gate: UploadGate,
    @Inject(CONFIG) config: Config,
  ) {
    this.workspaceLimit = config.ATTACHMENT_WORKSPACE_LIMIT_MB * 1024 * 1024;
  }

  /**
   * Stores one file. The person is checked before a byte is read, and again in the transaction that records the file.
   * The bytes are stored in between, under an id that is noted as trash until that transaction commits, so an upload
   * that dies half way leaves nothing for good.
   */
  async upload(
    userId: string,
    target: UploadTarget,
    name: string | undefined,
    request: Request,
    admit: Admit = admitAll,
  ): Promise<Attachment> {
    const place = await this.assertMayAdd(this.database.db, userId, target);
    await admit(place.workspaceId);
    await this.rateLimiter.enforce(ATTACHMENT_UPLOAD_LIMIT, userId);
    return this.gate.run(userId, async () => {
      const data = await readBody(request, ATTACHMENT_MAX_BYTES);
      const kind = this.storage.current;
      const [marker] = await this.database.db
        .insert(attachmentTrash)
        .values({ storage: kind })
        .returning({ id: attachmentTrash.id });
      if (!marker) throw new Error('The upload was not noted');
      const { id } = marker;
      const row = { id, name: fileName(name), contentType: contentTypeOf(data), size: data.length, storage: kind };
      // Bytes that failed to store stay noted: a bucket may still finish a request that timed out here, so the cleanup,
      // which waits, removes them.
      await this.storage.store(kind).put(id, data);
      await this.record(userId, target, row).catch(async (error: unknown) => {
        // At once, so refused uploads don't pile up. What can't be removed now stays noted for the cleanup.
        await this.discard(kind, id).catch((failure: unknown) => this.logger.warn({ error: errorForLog(failure) }));
        throw error;
      });
      return { id, name: row.name, contentType: row.contentType, size: row.size };
    });
  }

  /** The file's row, if the person may still add it and the workspace has room; takes its note out of the trash. */
  private async record(userId: string, target: UploadTarget, row: NewFile): Promise<void> {
    await this.database.transaction(async (tx) => {
      const { workspaceId, issueId, documentId } = await this.assertMayAdd(tx, userId, target, tx);
      // One upload of a workspace at a time from here to the commit, so two can't both fit in the last room.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`attachment:${workspaceId}`}, 0))`);
      const [used] = await tx
        .select({ bytes: sql<string>`coalesce(sum(${attachment.size}), 0)` })
        .from(attachment)
        .where(eq(attachment.workspaceId, workspaceId));
      if (Number(used?.bytes ?? 0) + row.size > this.workspaceLimit) {
        throw refuseFile('The workspace has no room for more files');
      }
      if (issueId === null && documentId === null) {
        const [waiting] = await tx
          .select({ bytes: sql<string>`coalesce(sum(${attachment.size}), 0)` })
          .from(attachment)
          .where(
            and(
              eq(attachment.workspaceId, workspaceId),
              eq(attachment.uploaderId, userId),
              isNull(attachment.issueId),
              isNull(attachment.documentId),
            ),
          );
        if (Number(waiting?.bytes ?? 0) + row.size > UNCLAIMED_MAX_BYTES) {
          throw refuseFile('Too many files are waiting for their issue to be created');
        }
      }
      const noted = await tx
        .delete(attachmentTrash)
        .where(eq(attachmentTrash.id, row.id))
        .returning({ id: attachmentTrash.id });
      // The cleanup took the bytes away: only an upload that hung for an hour.
      if (noted.length === 0) throw new Error('The upload took too long');
      await tx.insert(attachment).values({ ...row, workspaceId, issueId, documentId, uploaderId: userId });
    });
  }

  private async discard(kind: AttachmentStorageKind, id: string): Promise<void> {
    // A commit whose answer got lost reads as a failure: the bytes of a recorded file are kept.
    const [recorded] = await this.database.db
      .select({ id: attachment.id })
      .from(attachment)
      .where(eq(attachment.id, id));
    if (recorded) return;
    await this.storage.store(kind).delete(id);
    await this.database.db.delete(attachmentTrash).where(eq(attachmentTrash.id, id));
  }

  /** The file's row, for someone who may see it; otherwise not found, as for one that doesn't exist. */
  async find(userId: string, attachmentId: string, admit: Admit = admitAll): Promise<AttachmentRow> {
    const row = await this.database.transaction((tx) => this.visible(tx, userId, attachmentId));
    await admit(row.workspaceId);
    return row;
  }

  /** The bytes of a row that `find` gave. */
  async bytes(row: AttachmentRow): Promise<Buffer> {
    const data = await this.storage.store(row.storage).get(row.id);
    if (!data) throw new NotFoundException();
    return data;
  }

  /** Removes a file for good: by the person who sent it, an owner or an admin, as far as they can see it. */
  async remove(userId: string, attachmentId: string, admit: Admit = admitAll): Promise<Attachment> {
    return this.database.transaction(async (tx) => {
      const row = await this.visible(tx, userId, attachmentId);
      await admit(row.workspaceId);
      const actor = { userId, workspaceId: row.workspaceId };
      await this.permissions.lockCurrentMembers(tx, row.workspaceId, [userId]);
      const membership = await this.permissions.assertMember(tx, actor);
      if (row.uploaderId !== userId && !isWorkspaceAdmin(membership.role)) {
        throw new ForbiddenException('Only the person who added a file, an owner or an admin can delete it');
      }
      if (row.issueId !== null) await this.assertNotArchived(tx, row.issueId);
      if (row.documentId !== null) await this.assertDocumentNotArchived(tx, row.documentId);
      // The trigger releases the bytes.
      await tx.delete(attachment).where(eq(attachment.id, row.id));
      return { id: row.id, name: row.name, contentType: row.contentType, size: row.size };
    });
  }

  private async visible(client: Client, userId: string, attachmentId: string): Promise<AttachmentRow> {
    const [row] = await client.select().from(attachment).where(eq(attachment.id, attachmentId));
    if (!row) throw new NotFoundException();
    const actor: Actor = { userId, workspaceId: row.workspaceId };
    let may: boolean;
    if (row.issueId !== null) may = await this.permissions.canSeeIssue(client, actor, row.issueId);
    else if (row.documentId !== null) {
      may = (await findVisibleDocument(client, this.permissions, actor, row.documentId)) !== null;
    } else may = row.uploaderId === userId && (await this.permissions.findMembership(client, actor)) !== null;
    if (!may) throw new NotFoundException();
    return row;
  }

  /**
   * The person may add a file there: an issue or a document they see, in a project that isn't archived, or their own
   * workspace. With `tx` the membership and the issue or document are held until its commit, so a removal or a deletion
   * waits.
   */
  private async assertMayAdd(
    client: Client,
    userId: string,
    target: UploadTarget,
    tx?: Transaction,
  ): Promise<FilePlace> {
    let workspaceId: string;
    if ('issueId' in target) {
      const [found] = await client
        .select({ workspaceId: project.workspaceId })
        .from(issue)
        .innerJoin(project, eq(project.id, issue.projectId))
        .where(eq(issue.id, target.issueId));
      if (!found) throw new NotFoundException();
      workspaceId = found.workspaceId;
    } else if ('documentId' in target) {
      const [found] = await client
        .select({ workspaceId: document.workspaceId })
        .from(document)
        .where(eq(document.id, target.documentId));
      if (!found) throw new NotFoundException();
      workspaceId = found.workspaceId;
    } else {
      workspaceId = target.workspaceId;
    }
    const actor = { userId, workspaceId };
    if (tx) await this.permissions.lockCurrentMembers(tx, workspaceId, [userId]);
    if ('issueId' in target) {
      if (tx) await tx.select({ id: issue.id }).from(issue).where(eq(issue.id, target.issueId)).for('key share');
      const current = await this.permissions.assertCanSeeIssue(client, actor, target.issueId);
      await this.assertNotArchived(client, current.id);
      return { workspaceId, issueId: current.id, documentId: null };
    }
    if ('documentId' in target) {
      // `share`: a move to the trash changes the row without touching its key.
      if (tx)
        await tx.select({ id: document.id }).from(document).where(eq(document.id, target.documentId)).for('share');
      const current = await findVisibleDocument(client, this.permissions, actor, target.documentId);
      if (!current) throw new NotFoundException();
      await this.assertDocumentNotArchived(client, current.id);
      return { workspaceId, issueId: null, documentId: current.id };
    }
    await this.permissions.assertMember(client, actor);
    return { workspaceId, issueId: null, documentId: null };
  }

  /** The files of an archived project stay as they are, as its issues and comments do. */
  private async assertNotArchived(client: Client, issueId: string): Promise<void> {
    const [place] = await client
      .select({ archivedAt: project.archivedAt })
      .from(issue)
      .innerJoin(project, eq(project.id, issue.projectId))
      .where(eq(issue.id, issueId));
    if (place?.archivedAt) throw new ConflictException('The project is archived');
  }

  private async assertDocumentNotArchived(client: Client, documentId: string): Promise<void> {
    const [place] = await client
      .select({ archivedAt: project.archivedAt })
      .from(document)
      .innerJoin(project, eq(project.id, document.projectId))
      .where(eq(document.id, documentId));
    if (place?.archivedAt) throw new ConflictException('The project is archived');
  }
}
