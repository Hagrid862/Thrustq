import { Injectable, NotFoundException } from '@nestjs/common';
import type { DocumentTrash, DocumentVersion, DocumentVersionContent, DocumentVersions } from '@thrustq/shared';
import { and, desc, eq, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { Database, isAnyUuid, type Transaction } from '../database/database.js';
import { document, documentVersion, project } from '../database/schema.js';
import { PermissionService } from '../permission/permission.service.js';
import { projectVisibleTo, teamVisibleTo } from '../permission/visibility.js';
import { findVisibleDocument } from './document-rows.js';

/** The most deleted documents the trash lists; the rest show when these are restored or purged. */
const TRASH_LIMIT = 200;

const versionColumns = {
  id: documentVersion.id,
  title: documentVersion.title,
  authorId: documentVersion.authorId,
  createdAt: documentVersion.createdAt,
  updatedAt: documentVersion.updatedAt,
  length: sql<number>`char_length(${documentVersion.content})`.mapWith(Number),
};

const toVersion = (row: Omit<DocumentVersion, 'createdAt' | 'updatedAt'> & { createdAt: Date; updatedAt: Date }) => ({
  ...row,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

/** What of documents (#710) is read online and not synced: their history and the trash. */
@Injectable()
export class DocumentReader {
  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
  ) {}

  /** The document's history, the newest first. */
  versions(userId: string, documentId: string): Promise<DocumentVersions> {
    return this.database.snapshot(async (tx) => {
      await this.assertVisible(tx, userId, documentId);
      const rows = await tx
        .select(versionColumns)
        .from(documentVersion)
        .where(eq(documentVersion.documentId, documentId))
        .orderBy(desc(documentVersion.createdAt), desc(documentVersion.id));
      return { versions: rows.map(toVersion) };
    });
  }

  version(userId: string, documentId: string, versionId: string): Promise<DocumentVersionContent> {
    return this.database.snapshot(async (tx) => {
      await this.assertVisible(tx, userId, documentId);
      const [row] = await tx
        .select({ ...versionColumns, content: documentVersion.content })
        .from(documentVersion)
        .where(and(eq(documentVersion.documentId, documentId), eq(documentVersion.id, versionId)));
      if (!row) throw new NotFoundException();
      return { ...toVersion(row), content: row.content };
    });
  }

  /**
   * The deletions the person can still undo, the last first: a document whose own deletion it was, with how many went
   * with it. One of an archived project is not listed: nothing of it can be restored.
   */
  trash(userId: string, workspaceId: string): Promise<DocumentTrash> {
    return this.database.snapshot(async (tx) => {
      const { role } = await this.permissions.assertMember(tx, { userId, workspaceId });
      const rows = await tx
        .select({ document })
        .from(document)
        .leftJoin(project, eq(project.id, document.projectId))
        .where(
          and(
            eq(document.workspaceId, workspaceId),
            isNotNull(document.deletedAt),
            eq(document.deletedRootId, document.id),
            isNull(project.archivedAt),
            or(
              // Documents of the workspace itself are kept from guests.
              role === 'guest' ? undefined : and(isNull(document.teamId), isNull(document.projectId)),
              teamVisibleTo(userId, document.teamId),
              projectVisibleTo(userId, document.projectId),
            ),
          ),
        )
        .orderBy(desc(document.deletedAt), desc(document.id))
        .limit(TRASH_LIMIT);
      const children = await this.countUnder(
        tx,
        rows.map((row) => row.document.id),
      );
      return {
        items: rows.map(({ document: row }) => ({
          id: row.id,
          title: row.title,
          teamId: row.teamId,
          projectId: row.projectId,
          deletedAt: (row.deletedAt as Date).toISOString(),
          deletedById: row.deletedBy,
          children: children.get(row.id) ?? 0,
        })),
      };
    });
  }

  private async countUnder(tx: Transaction, rootIds: readonly string[]): Promise<Map<string, number>> {
    if (rootIds.length === 0) return new Map();
    const under = alias(document, 'under_document');
    const rows = await tx
      .select({ rootId: under.deletedRootId, count: sql<number>`count(*)`.mapWith(Number) })
      .from(under)
      .where(and(isAnyUuid(under.deletedRootId, rootIds), sql`${under.id} <> ${under.deletedRootId}`))
      .groupBy(under.deletedRootId);
    return new Map(rows.map((row) => [row.rootId as string, row.count]));
  }

  private async assertVisible(tx: Transaction, userId: string, documentId: string): Promise<void> {
    const [row] = await tx
      .select({ workspaceId: document.workspaceId })
      .from(document)
      .where(eq(document.id, documentId));
    const actor = { userId, workspaceId: row?.workspaceId ?? '' };
    if (!row || !(await findVisibleDocument(tx, this.permissions, actor, documentId))) throw new NotFoundException();
  }
}
