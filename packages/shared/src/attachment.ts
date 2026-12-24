// Files attached to issues, documents and comments (#701, #710). The text holds a Markdown link to the file; the bytes are stored by the
// API (in the database, or in an S3-compatible bucket) and read through it, with a permission check on every read.
import { z } from 'zod';
import { uuidSchema } from './sync/types.js';

/** The most bytes one file may have. */
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;

/** The most files one `issue.create` copies from other issues (a duplicate). */
export const ATTACHMENT_COPIES_MAX = 50;

/** The most characters a file name keeps. */
export const ATTACHMENT_NAME_MAX_LENGTH = 255;

/**
 * The only types shown in the page, each told by the file's first bytes. Every other file is
 * `application/octet-stream` and is only ever downloaded. No SVG: it can carry script.
 */
export const ATTACHMENT_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
export const ATTACHMENT_CONTENT_TYPES = [...ATTACHMENT_IMAGE_TYPES, 'application/octet-stream'] as const;
export type AttachmentContentType = (typeof ATTACHMENT_CONTENT_TYPES)[number];

export const isAttachmentImage = (contentType: string): boolean =>
  (ATTACHMENT_IMAGE_TYPES as readonly string[]).includes(contentType);

/** The header of an upload that carries the file's name, percent-encoded. A header, so no access log keeps it. */
export const ATTACHMENT_NAME_HEADER = 'x-file-name';

export const attachmentSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  contentType: z.enum(ATTACHMENT_CONTENT_TYPES),
  size: z.int().nonnegative(),
});
export type Attachment = z.infer<typeof attachmentSchema>;

export const attachmentParamsSchema = z.object({ attachmentId: uuidSchema });
export type AttachmentParams = z.infer<typeof attachmentParamsSchema>;

export const issueAttachmentParamsSchema = z.object({ issueId: uuidSchema });
export type IssueAttachmentParams = z.infer<typeof issueAttachmentParamsSchema>;

export const documentAttachmentParamsSchema = z.object({ documentId: uuidSchema });
export type DocumentAttachmentParams = z.infer<typeof documentAttachmentParamsSchema>;

export const workspaceAttachmentParamsSchema = z.object({ workspaceId: uuidSchema });
export type WorkspaceAttachmentParams = z.infer<typeof workspaceAttachmentParamsSchema>;

/** Files one page of a workspace's list has. */
export const ATTACHMENT_PAGE_SIZE = 50;

/** `GET /api/workspaces/{workspaceId}/attachments`. */
export const attachmentListQuerySchema = z.strictObject({
  /** `next_cursor` of the page before. */
  cursor: z.string().min(1).max(200).optional(),
});
export type AttachmentListQuery = z.infer<typeof attachmentListQuerySchema>;

/** One file of an owner's list of the workspace's files (#776). */
export const workspaceFileSchema = attachmentSchema.extend({
  created_at: z.iso.datetime(),
  uploader: z.object({ id: uuidSchema, name: z.string().nullable() }),
  /** The issue the file is on; `null` for a document's file. */
  issue: z.object({ id: uuidSchema, key: z.string(), title: z.string() }).nullable(),
  /** The document the file is on; `null` for an issue's file. */
  document: z.object({ id: uuidSchema, title: z.string() }).nullable(),
  /** Whether a text links to it now. A file nothing links to can only be found here. */
  linked: z.boolean(),
});
export type WorkspaceFile = z.infer<typeof workspaceFileSchema>;

export const workspaceFilePageSchema = z.object({
  items: z.array(workspaceFileSchema),
  next_cursor: z.string().nullable(),
  /** What all the workspace's files take up, and the most they may. */
  used_bytes: z.int().nonnegative(),
  limit_bytes: z.int().positive(),
});
export type WorkspaceFilePage = z.infer<typeof workspaceFilePageSchema>;

/** Where a file is read, by the people who may see the issue or document it is on. */
export const attachmentPath = (attachmentId: string): string => `/api/attachments/${attachmentId}`;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const PATH = new RegExp(`^/api/attachments/${UUID}$`, 'i');

/** Whether a link or an image of a text points at an attachment of this instance, and nothing else. */
export const isAttachmentPath = (url: string): boolean => PATH.test(url);

/** The most attachments one text is searched for. */
const MENTIONED_MAX = 200;

/** The ids of the attachments a text links to, each once, in lower case. */
export function attachmentIdsIn(markdown: string): string[] {
  const ids = new Set<string>();
  for (const [, id] of markdown.matchAll(new RegExp(`/api/attachments/(${UUID})`, 'gi'))) {
    ids.add((id as string).toLowerCase());
    if (ids.size >= MENTIONED_MAX) break;
  }
  return [...ids];
}

/** The Markdown that puts a file into a text: an image shows in place, any other file is a link to download it. */
export function attachmentMarkdown({ id, name, contentType }: Attachment): string {
  // Escaped, so a name can't end the link early or make another one.
  const label = name.replace(/[\\[\]`*_<>~]/g, '\\$&');
  return `${isAttachmentImage(contentType) ? '!' : ''}[${label}](${attachmentPath(id)})`;
}
