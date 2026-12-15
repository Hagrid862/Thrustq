import { z } from 'zod';
import { activityEventKindSchema, activityEventRefSideSchema, labelColorSchema } from './issue.js';
import { issuePrioritySchema } from './issue-priority.js';
import { issueRelationTypeSchema } from './issue-relation.js';
import { issueStatusSchema } from './issue-status.js';
import { projectAccessSchema, workspaceRoleSchema } from './organization.js';

// The owner's export of a workspace (#133): `GET /api/workspaces/{workspaceId}/export`. One JSON file. The format is
// documented in docs/guides/workspace-export.md; these schemas are what the tests and a reader of the file can check
// it against. A breaking change to the shape bumps `WORKSPACE_EXPORT_VERSION`.

/** The `format` member of every export file. */
export const WORKSPACE_EXPORT_FORMAT = 'thrustq-workspace-export';

/** The `version` member. Starts at 1; bumped when a member is renamed, removed or changes meaning. Adding one does not bump it. */
export const WORKSPACE_EXPORT_VERSION = 1;

/** `GET /api/workspaces/{workspaceId}/export`. */
export const workspaceExportParamsSchema = z.object({ workspaceId: z.uuid() });

export type WorkspaceExportParams = z.infer<typeof workspaceExportParamsSchema>;

const timestamp = z.iso.datetime();

export const exportedMemberSchema = z.object({
  userId: z.uuid(),
  email: z.string(),
  name: z.string().nullable(),
  role: workspaceRoleSchema,
  joinedAt: timestamp,
  /** Set for a former member: they are listed because issues, comments and Activity still name them. */
  removedAt: timestamp.nullable(),
});

export const exportedTeamSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** The team's Triage project. */
  defaultProjectId: z.uuid(),
  memberIds: z.array(z.uuid()),
  createdAt: timestamp,
});

export const exportedProjectSchema = z.object({
  id: z.uuid(),
  teamId: z.uuid(),
  name: z.string(),
  /** The prefix of its issue IDs (`WEB` in `WEB-42`). */
  prefix: z.string(),
  access: projectAccessSchema,
  archivedAt: timestamp.nullable(),
  /** The people listed on a private project. Empty for a public one, which everyone in the team sees. */
  memberIds: z.array(z.uuid()),
  createdAt: timestamp,
});

export const exportedLabelSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  color: labelColorSchema,
  createdAt: timestamp,
});

export const exportedCommentSchema = z.object({
  id: z.uuid(),
  authorId: z.uuid(),
  /** Markdown. */
  body: z.string(),
  createdAt: timestamp,
  editedAt: timestamp.nullable(),
});

/** One side of a move: the issue's ID in that project then. */
export const exportedMoveEndSchema = z.object({ projectId: z.uuid(), identifier: z.string() });

export const exportedActivitySchema = z.object({
  id: z.uuid(),
  actorId: z.uuid(),
  kind: activityEventKindSchema,
  /** Old and new values; the shape follows from `kind` (docs/architecture/data-model.md, `activity_event`). */
  data: z.record(z.string(), z.unknown()),
  /** For the comment kinds. The comment may have been deleted since. */
  commentId: z.uuid().nullable(),
  /** For `moved`: where the issue came from and where it went. */
  moved: z.partialRecord(activityEventRefSideSchema, exportedMoveEndSchema).nullable(),
  /**
   * For `relation_added` and `relation_removed`: the issue at the other end, as `{ projectId, identifier }` (its ID at
   * the time). `data` only says how this issue read the relation, so this is what ties the entry to an issue, also after
   * the relation is gone. A file made before this member existed has none: `null`.
   */
  relatedIssue: exportedMoveEndSchema.nullable().default(null),
  createdAt: timestamp,
});

export const exportedIssueSchema = z.object({
  id: z.uuid(),
  /** `WEB-42`: the project's prefix and the number. */
  identifier: z.string(),
  projectId: z.uuid(),
  number: z.number().int(),
  /** Every ID the issue had before, from moves between projects. The current one is not repeated. */
  previousIdentifiers: z.array(z.string()),
  title: z.string(),
  /** Markdown. */
  description: z.string(),
  status: issueStatusSchema,
  priority: issuePrioritySchema,
  assigneeId: z.uuid().nullable(),
  creatorId: z.uuid(),
  /** The parent issue's `id`, in the same project. */
  parentId: z.uuid().nullable(),
  /** `YYYY-MM-DD`. */
  dueDate: z.string().nullable(),
  labelIds: z.array(z.uuid()),
  createdAt: timestamp,
  updatedAt: timestamp,
  comments: z.array(exportedCommentSchema),
  activity: z.array(exportedActivitySchema),
});

/**
 * A relation between two issues (P15), once: `issueId` blocks, or is a duplicate of, `relatedIssueId`; a `related` pair
 * is in id order. Both are `id`s of `issues` of this file.
 */
export const exportedRelationSchema = z.object({
  id: z.uuid(),
  issueId: z.uuid(),
  relatedIssueId: z.uuid(),
  type: issueRelationTypeSchema,
  createdBy: z.uuid(),
  createdAt: timestamp,
});

/** The whole file. */
export const workspaceExportSchema = z.object({
  format: z.literal(WORKSPACE_EXPORT_FORMAT),
  version: z.literal(WORKSPACE_EXPORT_VERSION),
  exportedAt: timestamp,
  workspace: z.object({ id: z.uuid(), name: z.string(), slug: z.string(), createdAt: timestamp }),
  members: z.array(exportedMemberSchema),
  teams: z.array(exportedTeamSchema),
  projects: z.array(exportedProjectSchema),
  labels: z.array(exportedLabelSchema),
  issues: z.array(exportedIssueSchema),
  /** After `issues`, the one list that can be as long. */
  relations: z.array(exportedRelationSchema).default([]),
});

export type WorkspaceExport = z.infer<typeof workspaceExportSchema>;
