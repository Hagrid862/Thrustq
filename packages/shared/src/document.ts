// Documents (#710; docs/product/documents.md): Markdown pages of the workspace, a team or a project, nested under each
// other, with comments and a version history. The documents and their comments sync (`sync/rows.ts`); the history, the
// trash and the files of a document are read and written online, with the shapes below.
import { z } from 'zod';
import { uuidSchema } from './sync/types.js';

/** The most levels of documents under each other: a top-level document is level 1. */
export const DOCUMENT_MAX_DEPTH = 10;

/** How many versions of one document are kept: the oldest goes first. */
export const DOCUMENT_VERSION_LIMIT = 200;

/**
 * How long saves of one person, from one device, are kept as one version. A save that drops much of the text starts a
 * new one whatever the time (`DOCUMENT_VERSION_SHRINK`).
 */
export const DOCUMENT_VERSION_WINDOW_MINUTES = 10;

/** A save this many characters shorter than the version it would be folded into gets a version of its own. */
export const DOCUMENT_VERSION_SHRINK = 200;

/** How long a deleted document can be restored. */
export const DOCUMENT_TRASH_DAYS = 30;

/** How many document templates a workspace holds (#810). */
export const DOCUMENT_TEMPLATE_LIMIT = 100;

/** The most reactions a document, or one comment on it, holds. */
export const DOCUMENT_REACTION_LIMIT = 500;

/** One person's one emoji on a document or on a comment of it. */
export type DocumentReaction = { emoji: string; user_id: string };

/** Where a document is: the workspace (both `null`), a team or a project. Never both. */
export type DocumentPlace = { team_id: string | null; project_id: string | null };

export const sameDocumentPlace = (a: DocumentPlace, b: DocumentPlace): boolean =>
  a.team_id === b.team_id && a.project_id === b.project_id;

/** How many levels the document and those above it are, as far as `get` has them. */
export function documentDepth(get: (id: string) => { parent_id: string | null } | undefined, id: string): number {
  let depth = 0;
  let next: string | null = id;
  // One more than the limit is enough to know that it is over, and ends a loop.
  while (next !== null && depth <= DOCUMENT_MAX_DEPTH) {
    const row: { parent_id: string | null } | undefined = get(next);
    if (!row) break;
    depth += 1;
    next = row.parent_id;
  }
  return depth;
}

/** The reactions with this person's emoji on or off; `null` when that changes nothing, or there is no room for it. */
export function withReaction(
  reactions: readonly DocumentReaction[],
  userId: string,
  emoji: string,
  reacted: boolean,
): DocumentReaction[] | null {
  const mine = (entry: DocumentReaction) => entry.emoji === emoji && entry.user_id === userId;
  if (reactions.some(mine) === reacted) return null;
  if (!reacted) return reactions.filter((entry) => !mine(entry));
  if (reactions.length >= DOCUMENT_REACTION_LIMIT) return null;
  return [...reactions, { emoji, user_id: userId }];
}

/** The documents under `rootId`, parents before their children, without the root. A loop in the rows ends the walk. */
export function documentDescendants<D extends { id: string; parent_id: string | null }>(
  documents: Iterable<D>,
  rootId: string,
): D[] {
  const children = new Map<string, D[]>();
  for (const document of documents) {
    if (document.parent_id === null) continue;
    const siblings = children.get(document.parent_id);
    if (siblings) siblings.push(document);
    else children.set(document.parent_id, [document]);
  }
  const seen = new Set([rootId]);
  const found: D[] = [];
  const add = (parentId: string) => {
    for (const child of children.get(parentId) ?? []) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      found.push(child);
    }
  };
  add(rootId);
  // The array grows while it is walked: every level in turn.
  for (const document of found) add(document.id);
  return found;
}

export const documentParamsSchema = z.object({ documentId: uuidSchema });
export type DocumentParams = z.infer<typeof documentParamsSchema>;

export const documentVersionParamsSchema = z.object({ documentId: uuidSchema, versionId: uuidSchema });
export type DocumentVersionParams = z.infer<typeof documentVersionParamsSchema>;

/** One version of a document in its history, without the text. */
export const documentVersionSchema = z.object({
  id: uuidSchema,
  title: z.string(),
  authorId: uuidSchema,
  createdAt: z.iso.datetime(),
  /** When the last save folded into it was made. */
  updatedAt: z.iso.datetime(),
  /** Characters of the text. */
  length: z.int().nonnegative(),
});
export type DocumentVersion = z.infer<typeof documentVersionSchema>;

export const documentVersionsSchema = z.object({ versions: z.array(documentVersionSchema) });
export type DocumentVersions = z.infer<typeof documentVersionsSchema>;

export const documentVersionContentSchema = documentVersionSchema.extend({ content: z.string() });
export type DocumentVersionContent = z.infer<typeof documentVersionContentSchema>;

/** A deleted document that can be restored, with what was deleted with it. */
export const trashedDocumentSchema = z.object({
  id: uuidSchema,
  title: z.string(),
  teamId: uuidSchema.nullable(),
  projectId: uuidSchema.nullable(),
  deletedAt: z.iso.datetime(),
  deletedById: uuidSchema.nullable(),
  /** How many documents under it went to the trash with it, and come back with it. */
  children: z.int().nonnegative(),
});
export type TrashedDocument = z.infer<typeof trashedDocumentSchema>;

export const documentTrashSchema = z.object({ items: z.array(trashedDocumentSchema) });
export type DocumentTrash = z.infer<typeof documentTrashSchema>;
