import { z } from 'zod';
import { estimateScaleSchema } from './estimate.js';
import { initiativeStatusSchema } from './initiative.js';
import { activityEventKindSchema, activityEventRefSideSchema, labelColorSchema } from './issue.js';
import { issuePrioritySchema } from './issue-priority.js';
import { issueRelationTypeSchema } from './issue-relation.js';
import { issueStatusSchema } from './issue-status.js';
import { repeatUnitSchema, templateSubIssueRowSchema } from './issue-template.js';
import { projectAccessSchema, teamAccessSchema, workspaceRoleSchema } from './organization.js';
import { projectHealthSchema, projectStatusSchema } from './project.js';

// The owner's export of a workspace (#133): `GET /api/workspaces/{workspaceId}/export`. One JSON file. The format is
// documented in docs/guides/workspace-export.md; these schemas are what the tests and a reader of the file can check
// it against. A breaking change to the shape bumps `WORKSPACE_EXPORT_VERSION`.

/** The `format` member of every export file. */
export const WORKSPACE_EXPORT_FORMAT = 'thrustq-workspace-export';

/**
 * The `version` member. Starts at 1; bumped when a member is renamed, removed or changes meaning. Adding one does not
 * bump it, with one exception: 2 added cycles (#473), because a version 1 file has no `cycleId` and that must not read
 * as "in no cycle". The schema still reads a version 1 file.
 */
export const WORKSPACE_EXPORT_VERSION = 2;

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
  /** Public teams and sub-teams (#715). A file from before them reads as private, top-level teams. */
  access: teamAccessSchema.default('private'),
  parentId: z.uuid().nullable().default(null),
  memberIds: z.array(z.uuid()),
  /** Cycles are on for this team (P1). Version 2; a version 1 file reads as off. */
  cyclesEnabled: z.boolean().default(false),
  /** 1 to 8. Applies from the next cycle that has not started. Version 2; a version 1 file reads as the default, 2. */
  cycleLengthWeeks: z.number().int().default(2),
  /** 0 (Sunday) to 6 (Saturday). Version 2; a version 1 file reads as the default, 1 (Monday). */
  cycleStartWeekday: z.number().int().default(1),
  /** Weeks without a cycle after each one, and whether started issues join the running cycle (#705). */
  cycleCooldownWeeks: z.number().int().default(0),
  cycleAutoAdd: z.boolean().default(false),
  /** The team's estimate scale; `none` is off. A file made before estimates reads as off. */
  estimateScale: estimateScaleSchema.default('none'),
  /** Triage and the SLA rules in hours by priority (#708). A file made before them reads as off. */
  triageEnabled: z.boolean().default(false),
  slaRules: z
    .object({
      urgent: z.number().int().nullable(),
      high: z.number().int().nullable(),
      medium: z.number().int().nullable(),
      low: z.number().int().nullable(),
    })
    .default({ urgent: null, high: null, medium: null, low: null }),
  /** The team's workflow statuses, in workflow order. A file made before them has none. */
  statuses: z
    .array(
      z.object({ id: z.uuid(), category: issueStatusSchema, name: z.string(), color: labelColorSchema.nullable() }),
    )
    .default([]),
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
  /** The overview (#696). A file made before it reads as a project nobody filled in, which is what it was. */
  description: z.string().default(''),
  icon: z.string().nullable().default(null),
  color: labelColorSchema.nullable().default(null),
  status: projectStatusSchema.default('backlog'),
  priority: issuePrioritySchema.default('none'),
  leadId: z.uuid().nullable().default(null),
  /** `YYYY-MM-DD`. */
  startDate: z.string().nullable().default(null),
  targetDate: z.string().nullable().default(null),
  createdAt: timestamp,
});

export const exportedMilestoneSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  name: z.string(),
  /** Markdown. Empty in a file made before milestones had one. */
  description: z.string().default(''),
  /** `YYYY-MM-DD`. */
  targetDate: z.string().nullable(),
  createdAt: timestamp,
});

/** One person's reaction (#695), oldest first. */
export const exportedReactionSchema = z.object({ userId: z.uuid(), emoji: z.string(), createdAt: timestamp });

/** A comment on a project update (#775), oldest first. */
export const exportedProjectUpdateCommentSchema = z.object({
  id: z.uuid(),
  authorId: z.uuid(),
  /** Markdown. */
  body: z.string(),
  createdAt: timestamp,
  editedAt: timestamp.nullable(),
  reactions: z.array(exportedReactionSchema),
});

export const exportedProjectUpdateSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  authorId: z.uuid(),
  health: projectHealthSchema,
  /** Markdown. */
  body: z.string(),
  createdAt: timestamp,
  editedAt: timestamp.nullable(),
  /** The comments and reactions (#775). A file made before them has none. */
  comments: z.array(exportedProjectUpdateCommentSchema).default([]),
  reactions: z.array(exportedReactionSchema).default([]),
});

/** A document template (#810): of the workspace (`teamId` null) or of a team. */
export const exportedDocumentTemplateSchema = z.object({
  id: z.uuid(),
  teamId: z.uuid().nullable(),
  name: z.string(),
  title: z.string(),
  content: z.string(),
  icon: z.string().nullable(),
  color: z.string().nullable(),
  createdBy: z.uuid(),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const exportedInitiativeSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** Markdown. */
  description: z.string(),
  icon: z.string().nullable(),
  color: labelColorSchema.nullable(),
  status: initiativeStatusSchema,
  ownerId: z.uuid().nullable(),
  creatorId: z.uuid(),
  /** `YYYY-MM-DD`. */
  targetDate: z.string().nullable(),
  /** The initiative this one is part of (#810); a file made before it has none. */
  parentId: z.uuid().nullable().default(null),
  /** The `id`s of entries of `projects` that belong to it. */
  projectIds: z.array(z.uuid()),
  createdAt: timestamp,
});

export const exportedInitiativeUpdateSchema = z.object({
  id: z.uuid(),
  initiativeId: z.uuid(),
  authorId: z.uuid(),
  health: projectHealthSchema,
  /** Markdown. */
  body: z.string(),
  createdAt: timestamp,
  editedAt: timestamp.nullable(),
});

export const exportedLabelSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  color: labelColorSchema,
  /** A file made before label groups has none of the three. */
  description: z.string().default(''),
  parentId: z.uuid().nullable().default(null),
  isGroup: z.boolean().default(false),
  createdAt: timestamp,
});

/** A team's cycle (P1), version 2. Every cycle of the team that is still stored, over ones too. */
export const exportedCycleSchema = z.object({
  id: z.uuid(),
  teamId: z.uuid(),
  /** The team's own number, from 1. Never changes. */
  number: z.number().int(),
  /** Null: shown as "Cycle {number}". */
  name: z.string().nullable(),
  /** `YYYY-MM-DD`, whole days in UTC. `endsOn` belongs to the cycle. */
  startsOn: z.string(),
  endsOn: z.string(),
  /** Markdown. Empty in a file made before cycles had one (#705). */
  description: z.string().default(''),
  createdAt: timestamp,
});

export const exportedCommentSchema = z.object({
  id: z.uuid(),
  authorId: z.uuid(),
  /** The GitHub login that wrote it, when not a member: `authorId` is then only whom it is recorded under. */
  externalAuthor: z.string().nullable().default(null),
  /** Markdown. */
  body: z.string(),
  createdAt: timestamp,
  editedAt: timestamp.nullable(),
  // Threads (#695); a file made before them has top-level, open comments with no reactions.
  /** The first comment of the thread this one replies in. It may have been deleted since, and is then not listed. */
  parentId: z.uuid().nullable().default(null),
  resolvedAt: timestamp.nullable().default(null),
  resolvedById: z.uuid().nullable().default(null),
  reactions: z.array(exportedReactionSchema).default([]),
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
  /** The team's status inside that category, one of its team's `statuses`. */
  statusId: z.uuid().nullable().default(null),
  priority: issuePrioritySchema,
  assigneeId: z.uuid().nullable(),
  creatorId: z.uuid(),
  /** The parent issue's `id`, in the same project. */
  parentId: z.uuid().nullable(),
  /** `YYYY-MM-DD`. */
  dueDate: z.string().nullable(),
  labelIds: z.array(z.uuid()),
  /** The `id` of an entry of `cycles`. Version 2; a version 1 file has none: null, which there means "not carried". */
  cycleId: z.uuid().nullable().default(null),
  /** The `id` of an entry of `milestones`. */
  milestoneId: z.uuid().nullable().default(null),
  /** The issue's size, on its team's `estimateScale`. */
  estimate: z.number().int().nullable().default(null),
  /** When the issue was last set to Done. A file made before it has none: null, which there means "not carried". */
  completedAt: timestamp.nullable().default(null),
  /** The SLA's times (#708). A file made before them has none. */
  slaStartedAt: timestamp.nullable().default(null),
  slaBreachesAt: timestamp.nullable().default(null),
  slaCompletedAt: timestamp.nullable().default(null),
  /** When the issue was archived. A file made before archiving has none: null. Issues in the trash are not exported. */
  archivedAt: timestamp.nullable().default(null),
  createdAt: timestamp,
  updatedAt: timestamp,
  comments: z.array(exportedCommentSchema),
  activity: z.array(exportedActivitySchema),
  /** The reactions on the description (#695). */
  reactions: z.array(exportedReactionSchema).default([]),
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

/** A comment on a document (#710). Deleted ones are not listed. */
export const exportedDocumentCommentSchema = z.object({
  id: z.uuid(),
  authorId: z.uuid(),
  /** Markdown. */
  body: z.string(),
  /** The first comment of the thread this one replies in. It may have been deleted since, and is then not listed. */
  parentId: z.uuid().nullable(),
  createdAt: timestamp,
  editedAt: timestamp.nullable(),
  resolvedAt: timestamp.nullable(),
  resolvedById: z.uuid().nullable(),
  reactions: z.array(z.object({ userId: z.uuid(), emoji: z.string() })),
});

/** A document (#710). `teamId` and `projectId` both null: it is the workspace's. Those in the trash are not exported. */
export const exportedDocumentSchema = z.object({
  id: z.uuid(),
  teamId: z.uuid().nullable(),
  projectId: z.uuid().nullable(),
  /** The document it is under, in the same place. */
  parentId: z.uuid().nullable(),
  title: z.string(),
  /** Markdown. */
  content: z.string(),
  /** The icon chosen for it, and its colour; null draws the default. */
  icon: z.string().nullable(),
  color: labelColorSchema.nullable(),
  creatorId: z.uuid(),
  updatedById: z.uuid(),
  createdAt: timestamp,
  updatedAt: timestamp,
  reactions: z.array(z.object({ userId: z.uuid(), emoji: z.string() })),
  comments: z.array(exportedDocumentCommentSchema),
});

/** An issue template (#703), with its schedule when it repeats. */
export const exportedTemplateSchema = z.object({
  id: z.uuid(),
  /** `null`: a template of the whole workspace. */
  teamId: z.uuid().nullable(),
  projectId: z.uuid().nullable(),
  name: z.string(),
  title: z.string(),
  /** Markdown. */
  description: z.string(),
  status: issueStatusSchema.nullable(),
  /** The team's status inside that category, one of its team's `statuses`. */
  statusId: z.uuid().nullable().default(null),
  priority: issuePrioritySchema.nullable(),
  assigneeId: z.uuid().nullable(),
  labelIds: z.array(z.uuid()),
  dueInDays: z.number().int().nullable(),
  estimate: z.number().int().nullable(),
  subIssues: z.array(templateSubIssueRowSchema),
  /** `YYYY-MM-DD` days. `byId` is who the issues are made as. */
  repeat: z
    .object({ unit: repeatUnitSchema, every: z.number().int(), from: z.string(), next: z.string(), byId: z.uuid() })
    .nullable(),
  createdBy: z.uuid(),
  createdAt: timestamp,
  updatedAt: timestamp,
});

/** A file attached to an issue of `issues` (#701) or to a document of `documents` (#710), with its bytes. */
export const exportedAttachmentSchema = z.object({
  id: z.uuid(),
  /** One of the two is `null`: a file is on an issue or on a document. */
  issueId: z.uuid().nullable(),
  documentId: z.uuid().nullable(),
  uploaderId: z.uuid(),
  name: z.string(),
  contentType: z.string(),
  size: z.number().int(),
  createdAt: timestamp,
  /** Base64. `null` when the bytes can't be read any more (an unconfigured bucket, a lost object). */
  data: z.string().nullable(),
});

/** The whole file. */
export const workspaceExportSchema = z.object({
  format: z.literal(WORKSPACE_EXPORT_FORMAT),
  /** The version a file was made with: 2 now, 1 for a file made before cycles. */
  version: z.union([z.literal(1), z.literal(2)]),
  exportedAt: timestamp,
  workspace: z.object({ id: z.uuid(), name: z.string(), slug: z.string(), createdAt: timestamp }),
  members: z.array(exportedMemberSchema),
  teams: z.array(exportedTeamSchema),
  projects: z.array(exportedProjectSchema),
  labels: z.array(exportedLabelSchema),
  /** Version 2. Before `issues`, with the small lists. */
  cycles: z.array(exportedCycleSchema).default([]),
  /** Before `issues`, with the small lists. A file made before milestones has none. */
  milestones: z.array(exportedMilestoneSchema).default([]),
  projectUpdates: z.array(exportedProjectUpdateSchema).default([]),
  /** Before `issues`, with the small lists. A file made before templates were exported has none. */
  templates: z.array(exportedTemplateSchema).default([]),
  /** A file made before document templates has none. */
  documentTemplates: z.array(exportedDocumentTemplateSchema).default([]),
  /** A file made before initiatives has none. */
  initiatives: z.array(exportedInitiativeSchema).default([]),
  initiativeUpdates: z.array(exportedInitiativeUpdateSchema).default([]),
  issues: z.array(exportedIssueSchema),
  /** After `issues`, the one list that can be as long. */
  relations: z.array(exportedRelationSchema).default([]),
  /** After `relations`. A file made before documents has none. */
  documents: z.array(exportedDocumentSchema).default([]),
  /** Last: the files are the bulk of a big export. A file made before they were exported has none. */
  attachments: z.array(exportedAttachmentSchema).default([]),
});

export type WorkspaceExport = z.infer<typeof workspaceExportSchema>;
