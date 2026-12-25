import { NotFoundException } from '@nestjs/common';
import {
  DOCUMENT_MAX_DEPTH,
  DOCUMENT_VERSION_LIMIT,
  DOCUMENT_VERSION_SHRINK,
  DOCUMENT_VERSION_WINDOW_MINUTES,
} from '@thrustq/shared';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Client, Transaction } from '../database/database.js';
import { type DocumentRow, document, documentVersion } from '../database/schema.js';
import type { Actor, PermissionService } from '../permission/permission.service.js';

// What the handlers, the files and the history of documents (#710) share: who may see one, its tree and its versions.

/** Where a document is, as its row has it. */
export type Place = { readonly teamId: string | null; readonly projectId: string | null };

/**
 * The person sees the place: the project, the team, or, for a document of the workspace, the workspace itself, which a
 * guest doesn't (docs/architecture/permissions.md). `NotFoundException` otherwise.
 */
export async function assertPlaceVisible(
  client: Client,
  permissions: PermissionService,
  actor: Actor,
  place: Place,
): Promise<void> {
  if (place.projectId !== null) await permissions.assertCanSeeProject(client, actor, place.projectId);
  else if (place.teamId !== null) await permissions.assertCanSeeTeam(client, actor, place.teamId);
  else if ((await permissions.assertMember(client, actor)).role === 'guest') throw new NotFoundException();
}

/** The document, if the person sees it: a current member who sees its place, and it isn't in the trash. */
export async function findVisibleDocument(
  client: Client,
  permissions: PermissionService,
  actor: Actor,
  documentId: string,
): Promise<DocumentRow | null> {
  const [row] = await client
    .select()
    .from(document)
    .where(and(eq(document.id, documentId), eq(document.workspaceId, actor.workspaceId)));
  if (!row || row.deletedAt !== null) return null;
  const membership = await permissions.findMembership(client, actor);
  if (membership === null) return null;
  if (row.projectId !== null) return (await permissions.canSeeProject(client, actor, row.projectId)) ? row : null;
  if (row.teamId !== null) return (await permissions.canSeeTeam(client, actor, row.teamId)) ? row : null;
  return membership.role === 'guest' ? null : row;
}

/**
 * Holds the tree of the workspace's documents until the transaction ends: every change of who is under whom (create
 * under a parent, move, delete, restore) takes it first, so two of them can't make a loop or leave a live document
 * under a deleted one.
 */
export async function lockDocumentTree(tx: Transaction, workspaceId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`documents:${workspaceId}`}, 0))`);
}

/** How many levels the document and those above it are. */
export async function depthOf(client: Client, documentId: string): Promise<number> {
  let depth = 0;
  let next: string | null = documentId;
  // One more than the limit is enough to know that it is over.
  while (next !== null && depth <= DOCUMENT_MAX_DEPTH) {
    const [row]: { parentId: string | null }[] = await client
      .select({ parentId: document.parentId })
      .from(document)
      .where(eq(document.id, next));
    depth += 1;
    next = row?.parentId ?? null;
  }
  return depth;
}

/** Whether `documentId` is `ancestorId` or somewhere under it. */
export async function isUnder(client: Client, documentId: string, ancestorId: string): Promise<boolean> {
  let next: string | null = documentId;
  for (let steps = 0; next !== null && steps <= DOCUMENT_MAX_DEPTH; steps++) {
    if (next === ancestorId) return true;
    const [row]: { parentId: string | null }[] = await client
      .select({ parentId: document.parentId })
      .from(document)
      .where(eq(document.id, next));
    next = row?.parentId ?? null;
  }
  return false;
}

/** A row of the walk down from a document. */
export type Below = { id: string; level: number; deleted: boolean };

/**
 * The documents under `documentId`, level by level (1 is a child), the deleted ones included. The whole of it, however
 * deep: a move takes deleted documents along, which can put them past `DOCUMENT_MAX_DEPTH`, and one the walk missed
 * would stay in the old place.
 */
export async function documentsUnder(client: Client, documentId: string): Promise<Below[]> {
  const found: Below[] = [];
  const seen = new Set([documentId]);
  let parents = [documentId];
  for (let level = 1; parents.length > 0; level++) {
    const rows = (
      await client
        .select({ id: document.id, deletedAt: document.deletedAt })
        .from(document)
        .where(inArray(document.parentId, parents))
        .orderBy(document.id)
    ).filter((row) => !seen.has(row.id));
    for (const row of rows) seen.add(row.id);
    found.push(...rows.map((row) => ({ id: row.id, level, deleted: row.deletedAt !== null })));
    parents = rows.map((row) => row.id);
  }
  return found;
}

export interface VersionContext {
  readonly tx: Transaction;
  readonly actor: Actor;
  readonly now: Date;
  /** When the device made the change: before `now` for one made offline. */
  readonly madeAt?: Date;
  readonly clientId?: string;
}

/**
 * Keeps what the document says after a save. Saves of one person from one device within
 * `DOCUMENT_VERSION_WINDOW_MINUTES` of the first, and of the one before, are one version, except a save that drops much of the text, and one
 * that asks for its own (`apart`): a text someone else wrote, or wrote on another device, is never written over in the
 * history. The oldest go past `DOCUMENT_VERSION_LIMIT`.
 */
export async function recordVersion(
  { tx, actor, now, madeAt = now, clientId }: VersionContext,
  row: Pick<DocumentRow, 'id' | 'title' | 'content'>,
  apart = false,
): Promise<void> {
  const [latest] = await tx
    .select()
    .from(documentVersion)
    .where(eq(documentVersion.documentId, row.id))
    .orderBy(desc(documentVersion.createdAt), desc(documentVersion.id))
    .limit(1);
  const window = DOCUMENT_VERSION_WINDOW_MINUTES * 60_000;
  const folds =
    !apart &&
    clientId !== undefined &&
    latest !== undefined &&
    latest.authorId === actor.userId &&
    latest.clientId === clientId &&
    now.getTime() - latest.createdAt.getTime() < window &&
    // Saves made hours apart offline arrive together: they are not one.
    madeAt.getTime() - latest.updatedAt.getTime() < window &&
    row.content.length > latest.content.length - DOCUMENT_VERSION_SHRINK;
  if (folds) {
    await tx
      .update(documentVersion)
      .set({ title: row.title, content: row.content, updatedAt: madeAt })
      .where(eq(documentVersion.id, latest.id));
    return;
  }
  await tx.insert(documentVersion).values({
    documentId: row.id,
    title: row.title,
    content: row.content,
    authorId: actor.userId,
    clientId: clientId ?? null,
    // Ordered by when the server took them; `updatedAt` says when the person wrote.
    createdAt: now,
    updatedAt: madeAt,
  });
  const old = tx
    .select({ id: documentVersion.id })
    .from(documentVersion)
    .where(eq(documentVersion.documentId, row.id))
    .orderBy(desc(documentVersion.createdAt), desc(documentVersion.id))
    .offset(DOCUMENT_VERSION_LIMIT);
  await tx.delete(documentVersion).where(and(eq(documentVersion.documentId, row.id), inArray(documentVersion.id, old)));
}
