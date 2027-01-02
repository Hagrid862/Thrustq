import { z } from 'zod';
import { estimateScaleSchema, estimateSchema } from './estimate.js';
import { activityEventKindSchema, labelColorSchema } from './issue.js';
import { type IssueFilter, issueFilterSchema, timeZoneSchema } from './issue-filter.js';
import { issuePrioritySchema } from './issue-priority.js';
import { issueRelationSideSchema } from './issue-relation.js';
import { issueStatusSchema, workflowStatusSchema } from './issue-status.js';
import { projectAccessSchema, teamAccessSchema, workspaceRoleSchema } from './organization.js';
import { emojiSchema } from './reaction.js';
import { parseSearchQuery } from './search-query.js';
import {
  bodySchema,
  dateSchema,
  labelDescriptionSchema,
  syncNameSchema,
  textSchema,
  timestampSchema,
  titleSchema,
  uniqueList,
  uuidSchema,
} from './sync/types.js';
import { teamStatusNameSchema } from './team-status.js';
import { isStorableText } from './text.js';

// The HTTP endpoints for issues (#405, epic #403): plain request and response for an API token, an agent or a script,
// next to the sync protocol that the web app uses. Every write is one mutation of the registry (`sync/mutations.ts`)
// run by the push service, so these bodies are the mutations' arguments in a friendlier shape and never a second way
// to change data. Names are `snake_case` like the mutations' arguments and the sync rows.

/** The most items a page holds, and what it holds when `limit` is left out. */
export const ISSUE_API_PAGE_MAX = 100;
export const ISSUE_API_PAGE_DEFAULT = 50;
/** The most sub-issues one issue answers with. A parent with more is read through the list, `parent_id=…`. */
export const ISSUE_API_SUB_ISSUES_MAX = 100;
/** The most relations one issue answers with (the oldest first). */
export const ISSUE_API_RELATIONS_MAX = 100;
/** The most people one reaction of an answer names; `count` says how many there are. */
export const ISSUE_API_REACTION_USERS_MAX = 50;
/** The longest search text. */
export const ISSUE_API_QUERY_MAX_LENGTH = 200;
/** The longest `Idempotency-Key`. */
export const IDEMPOTENCY_KEY_MAX_LENGTH = 128;
/** Writes one API token may make in a minute, over every route. A `429` with `Retry-After` past it. */
export const ISSUE_API_WRITES_PER_MINUTE = 60;
/** The biggest JSON body the issue write routes take, in bytes: 100,000 characters of description, escaped. */
export const ISSUE_API_BODY_BYTES = 1024 * 1024;

// Path parameters.

export const workspaceParamsSchema = z.object({ workspaceId: z.uuid() });
export type WorkspaceParams = z.infer<typeof workspaceParamsSchema>;

/**
 * The id of an issue (`019…`) or its key (`WEB-42`, an old key of an issue that moved too). Never `.` or `..`, which
 * a URL reads as steps of its path, encoded or not.
 */
export const issueRefSchema = z
  .string()
  .min(1)
  .max(64)
  .refine((value) => value !== '.' && value !== '..', 'Must be an issue id or key');

export const issueRefParamsSchema = z.object({ idOrKey: issueRefSchema });
export type IssueRefParams = z.infer<typeof issueRefParamsSchema>;

export const issueLabelParamsSchema = z.object({ idOrKey: issueRefSchema, labelId: z.uuid() });
export type IssueLabelParams = z.infer<typeof issueLabelParamsSchema>;

export const issueRelationParamsSchema = z.object({ idOrKey: issueRefSchema, relationId: z.uuid() });
export type IssueRelationParams = z.infer<typeof issueRelationParamsSchema>;

// Responses.

/** A person as an issue shows them: never an e-mail address, and no name for someone who has left the workspace. */
export const personRefSchema = z.object({ id: z.uuid(), name: z.string().nullable() });
export type PersonRef = z.infer<typeof personRefSchema>;

export const labelRefSchema = z.object({ id: z.uuid(), name: z.string(), color: labelColorSchema });
export type LabelRef = z.infer<typeof labelRefSchema>;

export const issueProjectRefSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  prefix: z.string(),
  team_id: z.uuid(),
  archived: z.boolean(),
});
export type IssueProjectRef = z.infer<typeof issueProjectRefSchema>;

/**
 * A cycle of a team (docs/product/cycles.md): a stretch of whole days in UTC, `ends_on` included. `current` is true while
 * today (UTC) is in it. Without a `name` it reads "Cycle {number}".
 */
export const cycleRefSchema = z.object({
  id: z.uuid(),
  number: z.int().positive(),
  name: z.string().nullable(),
  starts_on: dateSchema,
  ends_on: dateSchema,
  current: z.boolean(),
});
export type CycleRef = z.infer<typeof cycleRefSchema>;

/** An issue in a list: what a row of the list shows. */
export const issueSummarySchema = z.object({
  id: z.uuid(),
  /** `WEB-42`: the project's prefix and the issue's number. */
  key: z.string(),
  number: z.int().positive(),
  workspace_id: z.uuid(),
  title: z.string(),
  /** The category of the status: what filters and automations read. */
  status: issueStatusSchema,
  /** The team's own status inside that category, and its name (GET /api/workspaces/{id}/statuses). */
  status_id: z.uuid().nullable().default(null),
  status_name: z.string().nullable().default(null),
  priority: issuePrioritySchema,
  assignee: personRefSchema.nullable(),
  labels: z.array(labelRefSchema),
  project: issueProjectRefSchema,
  /** The parent issue, always in the same project. */
  parent: z.object({ id: z.uuid(), key: z.string() }).nullable(),
  /** The cycle the issue is in, always one of the team that owns its project (P2). */
  cycle: cycleRefSchema.nullable(),
  due_date: dateSchema.nullable(),
  /** The issue's size on its team's estimate scale (`estimate_scale` of `GET …/teams`). */
  estimate: z.int().positive().nullable(),
  // A missing key reads as `null`, so a newer MCP server still reads an older API.
  /** The milestone of its project the issue is in. */
  milestone_id: z.uuid().nullable().default(null),
  /** Out of its team's triage queue until then. */
  snoozed_until: timestampSchema.nullable().default(null),
  /** The SLA clock, when the team has a rule for the issue's priority: since when, due when, and when it was met. */
  sla_started_at: timestampSchema.nullable().default(null),
  sla_breaches_at: timestampSchema.nullable().default(null),
  sla_completed_at: timestampSchema.nullable().default(null),
  completed_at: timestampSchema.nullable().default(null),
  /** When the issue was archived, else `null`. */
  archived_at: timestampSchema.nullable(),
  created_at: timestampSchema,
  updated_at: timestampSchema,
});
export type IssueSummary = z.infer<typeof issueSummarySchema>;

/**
 * A relation as the issue that is asked about reads it (P15): `type` is how **this** issue sees it (`blocks`,
 * `blocked_by`, `related`, `duplicate_of`, `duplicated_by`) and `issue` is the other one. Only a relation to an issue
 * the caller can see is ever listed: nothing names an issue they can't.
 */
export const issueRelationEntrySchema = z.object({
  /** The id of the relation, for `DELETE /api/issues/{idOrKey}/relations/{relationId}`. */
  id: z.uuid(),
  type: issueRelationSideSchema,
  issue: z.object({ id: z.uuid(), key: z.string(), title: z.string(), status: issueStatusSchema }),
});
export type IssueRelationEntry = z.infer<typeof issueRelationEntrySchema>;

/** One emoji on a comment or a description, with who put it there, oldest first. */
export const reactionSummarySchema = z.object({
  emoji: z.string(),
  count: z.int().positive(),
  /** The first `ISSUE_API_REACTION_USERS_MAX` of them. */
  users: z.array(personRefSchema),
});
export type ReactionSummary = z.infer<typeof reactionSummarySchema>;

/** One issue with its text: the answer of every write, and the start of the answer of `GET /api/issues/{idOrKey}`. */
export const issueSchema = issueSummarySchema.extend({
  creator: personRefSchema,
  description: z.string(),
  /** +1 on every description change. A description update says which version it was written against. */
  description_version: z.int().nonnegative(),
  /** At most `ISSUE_API_SUB_ISSUES_MAX`, by number. */
  sub_issues: z.array(issueSummarySchema),
  /** At most `ISSUE_API_RELATIONS_MAX`, oldest first, only to issues the caller can see. */
  relations: z.array(issueRelationEntrySchema),
  /** The reactions on the description (#695). */
  reactions: z.array(reactionSummarySchema).default([]),
});
export type Issue = z.infer<typeof issueSchema>;

export const commentSchema = z.object({
  id: z.uuid(),
  issue_id: z.uuid(),
  author: personRefSchema,
  /**
   * The GitHub login that wrote a comment issue sync brought over, when that account is no member here (the GitHub App).
   * `author` is then only whom the comment is recorded under, not who wrote it. A missing key reads as `null`.
   */
  external_author: z.string().nullable().default(null),
  body: z.string(),
  created_at: timestampSchema,
  edited_at: timestampSchema.nullable(),
  // Threads and reactions (#695). A missing key reads as none, so a newer MCP server still reads an older API.
  /** The first comment of the thread this one replies in, `null` for a first comment. It may since be deleted. */
  parent_id: z.uuid().nullable().default(null),
  /** When the thread was resolved: only ever set on its first comment. */
  resolved_at: timestampSchema.nullable().default(null),
  resolved_by: personRefSchema.nullable().default(null),
  reactions: z.array(reactionSummarySchema).default([]),
});
export type Comment = z.infer<typeof commentSchema>;

/** The keys a `moved` entry names, only the ones in a project the caller can see. */
export const activityMovedSchema = z.object({
  from: z.string().nullable(),
  to: z.string().nullable(),
});

/** A cycle as a `cycle_rollover` entry names it. */
export const activityCycleSchema = z.object({ number: z.int(), name: z.string().nullable() });

export const activityRolloverSchema = z.object({
  /** `null` for a cycle the caller can't see (the issue has since moved to another team), or one that is gone. */
  from: activityCycleSchema.nullable(),
  to: activityCycleSchema.nullable(),
  /** The line the web app shows: "Moved to Cycle 5 (rollover)". */
  text: z.string(),
});

export const activityEntrySchema = z.object({
  id: z.uuid(),
  kind: activityEventKindSchema,
  actor: personRefSchema,
  /** Old and new values per `kind` (the data model's `activity_event`). Ids, never a project of another scope. */
  data: z.record(z.string(), z.unknown()),
  comment_id: z.uuid().nullable(),
  /** Only for `moved`. */
  moved: activityMovedSchema.nullable(),
  /** Only for `cycle_rollover`. A missing key reads as `null`, so a newer MCP server still reads an older API. */
  rollover: activityRolloverSchema.nullable().default(null),
  created_at: timestampSchema,
});
export type ActivityEntry = z.infer<typeof activityEntrySchema>;

const pageOf = <T extends z.ZodType>(item: T) =>
  z.object({
    items: z.array(item),
    /** Send it back as `cursor` for the next page. Null on the last one. */
    next_cursor: z.string().nullable(),
  });

export const issuePageSchema = pageOf(issueSummarySchema);
export type IssuePage = z.infer<typeof issuePageSchema>;
export const commentPageSchema = pageOf(commentSchema);
/** An issue in the trash. */
export const trashedIssueSchema = issueSummarySchema.extend({
  deleted_at: timestampSchema,
  deleted_by: personRefSchema.nullable(),
  /** From when it may be removed for good. */
  purge_at: timestampSchema,
});
export type TrashedIssue = z.infer<typeof trashedIssueSchema>;
export const trashPageSchema = pageOf(trashedIssueSchema);
export type TrashPage = z.infer<typeof trashPageSchema>;

/** The most issues one `trash/purge` names, and the most it removes when it names none. */
export const TRASH_PURGE_MAX = 200;

/**
 * `POST /api/workspaces/{workspaceId}/trash/purge`: removes deleted issues for good, before their 30 days are over.
 * With `issue_ids` only those; without them everything in the trash, up to `TRASH_PURGE_MAX` a request.
 */
export const trashPurgeBodySchema = z.strictObject({
  issue_ids: uniqueList(uuidSchema, TRASH_PURGE_MAX).min(1).optional(),
});
export type TrashPurgeBody = z.infer<typeof trashPurgeBodySchema>;

export const trashPurgeSchema = z.object({
  /** The ids removed by this request. */
  purged: z.array(z.uuid()),
  /** With no `issue_ids`: whether more is waiting for another request. */
  more: z.boolean(),
});
export type TrashPurge = z.infer<typeof trashPurgeSchema>;
export type CommentPage = z.infer<typeof commentPageSchema>;
export const activityPageSchema = pageOf(activityEntrySchema);
export type ActivityPage = z.infer<typeof activityPageSchema>;

/** `GET /api/issues/{idOrKey}`: the issue, its sub-issues, and the first page of its comments and Activity. */
export const issueDetailSchema = issueSchema.extend({
  comments: commentPageSchema,
  activity: activityPageSchema,
});
export type IssueDetail = z.infer<typeof issueDetailSchema>;

export const teamItemSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** The team's Triage project: where an issue goes when only the team is named. */
  default_project_id: z.uuid(),
  /** `public`: every member of the workspace except guests sees the team. */
  access: teamAccessSchema,
  /** The parent of a sub-team, else `null`. */
  parent_id: z.uuid().nullable(),
  /** Which estimates the team's issues take; `none` is off. */
  estimate_scale: estimateScaleSchema,
  created_at: timestampSchema,
});
export const teamListSchema = z.object({ teams: z.array(teamItemSchema) });
export type TeamList = z.infer<typeof teamListSchema>;

export const projectItemSchema = z.object({
  id: z.uuid(),
  team_id: z.uuid(),
  name: z.string(),
  prefix: z.string(),
  access: projectAccessSchema,
  archived: z.boolean(),
  created_at: timestampSchema,
});
export const projectListSchema = z.object({ projects: z.array(projectItemSchema) });
export type ProjectList = z.infer<typeof projectListSchema>;

export const memberItemSchema = z.object({
  user_id: z.uuid(),
  name: z.string().nullable(),
  email: z.string(),
  role: workspaceRoleSchema,
});
export const memberListSchema = z.object({ members: z.array(memberItemSchema) });
export type MemberList = z.infer<typeof memberListSchema>;

export const cycleItemSchema = cycleRefSchema.extend({
  team_id: z.uuid(),
  description: z.string().default(''),
  created_at: timestampSchema,
});
export type CycleItem = z.infer<typeof cycleItemSchema>;
export const cycleListSchema = z.object({ cycles: z.array(cycleItemSchema) });
export type CycleList = z.infer<typeof cycleListSchema>;

/** A label as the workspace's list gives it: with its description and its group. */
export const labelDetailSchema = labelRefSchema.extend({
  description: z.string(),
  /** The group the label is in, else `null`. */
  parent_id: z.uuid().nullable(),
  /** A group holds labels and can't be put on an issue. */
  is_group: z.boolean(),
});
export const labelListSchema = z.object({ labels: z.array(labelDetailSchema) });
export type LabelList = z.infer<typeof labelListSchema>;

/** A status of a team (#714). */
export const teamStatusRefSchema = z.object({
  id: z.uuid(),
  team_id: z.uuid(),
  category: issueStatusSchema,
  name: z.string(),
  color: labelColorSchema.nullable(),
});
export type TeamStatusRef = z.infer<typeof teamStatusRefSchema>;

/** The fixed workflow, in workflow order, with the priorities (highest first) for a client that builds a form. */
export const statusListSchema = z.object({
  statuses: z.array(z.object({ id: issueStatusSchema, name: z.string() })),
  priorities: z.array(z.object({ id: issuePrioritySchema, name: z.string() })),
  /** The statuses of each team the caller can see, in workflow order. `statuses` are their categories. */
  team_statuses: z.array(teamStatusRefSchema).default([]),
});
export type StatusList = z.infer<typeof statusListSchema>;

export const searchHitSchema = z.object({
  issue: issueSummarySchema,
  /** Where the searched words are in `issue.title`, as `match.ranges`. */
  title_ranges: z.array(z.object({ start: z.number().int().min(0), end: z.number().int().min(0) })).optional(),
  /** Set when the words are in the description or a comment only, never when the title or key has them. */
  match: z
    .object({
      field: z.enum(['description', 'comment']),
      snippet: z.string(),
      /** Where the searched words are in `snippet` (UTF-16 offsets, `end` exclusive, in order), to mark them. */
      ranges: z.array(z.object({ start: z.number().int().min(0), end: z.number().int().min(0) })).optional(),
    })
    .nullable(),
  /** Set when the text was an old key of an issue that moved: that key. `issue.key` is where it lives now. */
  moved_from: z.string().nullable(),
});
export type SearchHit = z.infer<typeof searchHitSchema>;
export const searchResultSchema = z.object({ items: z.array(searchHitSchema) });
export type SearchResult = z.infer<typeof searchResultSchema>;

// Queries. Values are strings, as a query string has them; lists are comma-separated.

const commaList = (item: z.ZodType, what: string) =>
  z
    .string()
    .min(1)
    .max(1000)
    .refine((value) => value.split(',').every((part) => item.safeParse(part).success), {
      message: `Must be a comma-separated list of ${what}`,
    });

const wholeNumber = z.string().regex(/^[0-9]{1,4}$/, 'Must be a whole number');
const limitSchema = wholeNumber.refine((value) => Number(value) >= 1 && Number(value) <= ISSUE_API_PAGE_MAX, {
  message: `Must be from 1 to ${ISSUE_API_PAGE_MAX}`,
});
const cursorQuery = z.string().min(1).max(512);
/** Every word of a search is one more scan of the visible texts, so a search has few of them. */
export const ISSUE_API_QUERY_MAX_WORDS = 8;
const textUpToWords = (countedIn: (text: string) => string) =>
  z
    .string()
    .trim()
    .min(1)
    .max(ISSUE_API_QUERY_MAX_LENGTH)
    .refine(isStorableText, 'Must be Unicode text without U+0000')
    .refine((text) => countedIn(text).split(/\s+/).length <= ISSUE_API_QUERY_MAX_WORDS, {
      message: `Use at most ${ISSUE_API_QUERY_MAX_WORDS} words`,
    });

const searchText = textUpToWords((text) => text);

/** The longest `filter` parameter, in characters of JSON: room for the 20 conditions with a few dozen ids each, groups included. */
export const ISSUE_API_FILTER_MAX_LENGTH = 8000;

/**
 * The `filter` parameter as an `IssueFilter`: JSON text checked by the shared schema (#420, product rule P4), the one
 * the web app's filter panel and saved views use. Anything else is a message that says what is wrong, for the 400.
 */
export function parseIssueFilterParam(text: string): { filter: IssueFilter } | { error: string } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { error: 'Must be JSON: {"version":2,"match":"all","conditions":[…]}' };
  }
  const parsed = issueFilterSchema.safeParse(json);
  if (parsed.success) return { filter: parsed.data };
  const first = parsed.error.issues[0];
  const where = first?.path.length ? ` at ${first.path.join('.')}` : '';
  return { error: `Not a valid filter${where}: ${first?.message ?? 'invalid'}` };
}

const filterParam = z
  .string()
  .min(1)
  .max(ISSUE_API_FILTER_MAX_LENGTH)
  .superRefine((text, context) => {
    const parsed = parseIssueFilterParam(text);
    if ('error' in parsed) context.addIssue({ code: 'custom', message: parsed.error });
  })
  .describe(
    'The filter model as JSON text: {"version":2,"match":"all"|"any","conditions":[{"field":"status"|"priority"|"label"|"assignee"|"creator"|"project"|"cycle"|"due_date"|"created"|"updated","op":"is_any_of"|"is_none_of"|"is_empty"|"is_not_empty","values":[…]}]}. Version 3 adds groups ("groups":[{"match","conditions","groups"?}], two levels), the fields team, milestone, parent (an issue id), relation (blocked | blocking | related | duplicate | has_sub_issues), team_status, estimate, subscriber (me), content, completed and sla (on_track | at_risk | breached | met | missed; is_empty is no SLA), and date ranges such as "2026-01-01..2026-01-31" (either side may be left out) for due_date, created and updated. At most 20 conditions in all; is_empty and is_not_empty have no values; null in assignee values is unassigned. Values: due_date overdue | due_this_week; created and updated last_24h | last_7d | last_30d; cycle current | upcoming | a cycle id; creator a user id. Dates are counted in the time_zone parameter (UTC without it). Joined with the other filters by AND.',
  );

/** `sla` is the nearest running deadline first; a finished SLA and none come last in either order. */
export const issueSortSchema = z.enum(['updated_at', 'created_at', 'priority', 'due_date', 'sla']);
export type IssueSort = z.infer<typeof issueSortSchema>;

/**
 * `GET /api/workspaces/{workspaceId}/issues`. Every filter is optional; they all have to match: the simple parameters
 * and the `filter` are joined with AND.
 */
export const issueListQuerySchema = z.strictObject({
  team_id: commaList(uuidSchema, 'ids').optional(),
  project_id: commaList(uuidSchema, 'ids').optional(),
  status: commaList(issueStatusSchema, 'statuses').optional(),
  priority: commaList(issuePrioritySchema, 'priorities').optional(),
  /** Ids, `me`, or `none` for unassigned. */
  assignee_id: commaList(z.union([uuidSchema, z.literal('me'), z.literal('none')]), 'ids, me or none').optional(),
  /** Issues with any of these labels. */
  label_id: commaList(uuidSchema, 'ids').optional(),
  /** The sub-issues of one issue, or `none` for issues that are not sub-issues. */
  parent_id: z.union([uuidSchema, z.literal('none')]).optional(),
  /** The issues in a cycle: `current` (the running cycle of any team you see), a cycle id, or `none` for issues in no cycle. */
  cycle: z.union([uuidSchema, z.literal('current'), z.literal('none')]).optional(),
  /**
   * The filters v2 model as JSON text (`{"version":2,"match":"all","conditions":[…]}`, `IssueFilter`): all or any of its
   * conditions, each one "is any of", "is none of", "is empty" or "is not empty". It narrows the issues further, like
   * the parameters above.
   */
  filter: filterParam.optional(),
  /**
   * The time zone (IANA name, `Europe/Warsaw`) whose calendar the `filter` reads "overdue" and "due this week" in: UTC
   * when left out. Last 24 hours, 7 days and 30 days are instants and cycles are whole days in UTC, so neither moves.
   */
  time_zone: timeZoneSchema.optional(),
  /** `true` lists archived issues too. */
  include_archived: z.enum(['true', 'false']).optional(),
  /** Words in the title or the description; every word has to be in one of them. */
  q: searchText.optional(),
  /** A saved view of yours or of your team: its scope and filters are joined with the other filters by AND. */
  view_id: uuidSchema.optional(),
  sort: issueSortSchema.optional(),
  order: z.enum(['asc', 'desc']).optional(),
  limit: limitSchema.optional(),
  cursor: cursorQuery.optional(),
});
export type IssueListQuery = z.infer<typeof issueListQuerySchema>;

/** `GET /api/issues/{idOrKey}`. A key needs the workspace when several of yours have a project with that prefix. */
export const issueGetQuerySchema = z.strictObject({
  workspace_id: z.uuid().optional(),
  comments_limit: limitSchema.optional(),
  activity_limit: limitSchema.optional(),
});
export type IssueGetQuery = z.infer<typeof issueGetQuerySchema>;

/** `GET /api/issues/{idOrKey}/comments` and `/activity`. */
export const issuePageQuerySchema = z.strictObject({
  workspace_id: z.uuid().optional(),
  limit: limitSchema.optional(),
  cursor: cursorQuery.optional(),
});
export type IssuePageQuery = z.infer<typeof issuePageQuerySchema>;

/** The key needs the workspace for a write too, when it is ambiguous. */
/** `GET /api/workspaces/{workspaceId}/trash`. */
export const trashQuerySchema = z.strictObject({
  project_id: uuidSchema.optional(),
  limit: limitSchema.optional(),
  cursor: cursorQuery.optional(),
});
export type TrashQuery = z.infer<typeof trashQuerySchema>;

export const issueWriteQuerySchema = z.strictObject({ workspace_id: z.uuid().optional() });
export type IssueWriteQuery = z.infer<typeof issueWriteQuerySchema>;

/** The reaction routes: `comment_id` for a reaction on a comment, none for one on the description. */
export const issueReactionQuerySchema = issueWriteQuerySchema.extend({ comment_id: uuidSchema.optional() });
export type IssueReactionQuery = z.infer<typeof issueReactionQuerySchema>;

export const teamListQuerySchema = z.strictObject({});
export const projectListQuerySchema = z.strictObject({ team_id: z.uuid().optional() });
export type ProjectListQuery = z.infer<typeof projectListQuerySchema>;

/** `GET /api/workspaces/{workspaceId}/cycles`: of these teams, and only the running cycles with `current=true`. */
export const cycleListQuerySchema = z.strictObject({
  team_id: commaList(uuidSchema, 'ids').optional(),
  current: z.enum(['true', 'false']).optional(),
  /** Only the finished, the running or the coming cycles, by today in UTC. */
  state: z.enum(['past', 'current', 'upcoming']).optional(),
});
export type CycleListQuery = z.infer<typeof cycleListQuerySchema>;

/** `GET /api/workspaces/{workspaceId}/search`. */
export const searchQuerySchema = z.strictObject({
  // The filters typed into a search (`status:done`, see `search-query.ts`) are not words to look for.
  q: textUpToWords((text) => parseSearchQuery(text).text),
  limit: limitSchema.optional(),
});
export type SearchQuery = z.infer<typeof searchQuerySchema>;

// Request bodies.

/**
 * `POST /api/workspaces/{workspaceId}/issues` is `issue.create`. Name the project, or the team to use its Triage
 * project; a sub-issue (`parent_id`) may name neither and goes to its parent's project.
 */
export const createIssueBodySchema = z
  .strictObject({
    title: titleSchema,
    project_id: uuidSchema.optional(),
    team_id: uuidSchema.optional(),
    description: textSchema.optional(),
    status: issueStatusSchema.optional(),
    /** A status of the project's team, in place of `status`. */
    status_id: uuidSchema.optional(),
    priority: issuePrioritySchema.optional(),
    assignee_id: uuidSchema.nullable().optional(),
    label_ids: uniqueList(uuidSchema).optional(),
    due_date: dateSchema.nullable().optional(),
    parent_id: uuidSchema.nullable().optional(),
    /** A cycle of the team that owns the project (P2). */
    cycle_id: uuidSchema.nullable().optional(),
    /** A value of the team's estimate scale: 1, 2, 4, 8, 16 (exponential), and so on. */
    estimate: estimateSchema.nullable().optional(),
    /** A milestone of the project. */
    milestone_id: uuidSchema.nullable().optional(),
  })
  .refine((body) => !(body.status !== undefined && body.status_id !== undefined), {
    message: 'Name the status or the status_id, not both',
    path: ['status_id'],
  })
  .refine((body) => !(body.project_id !== undefined && body.team_id !== undefined), {
    message: 'Name the project or the team, not both',
    path: ['team_id'],
  })
  .refine((body) => body.project_id !== undefined || body.team_id !== undefined || (body.parent_id ?? null) !== null, {
    message: 'Name the project, or the team for its Triage project',
    path: ['project_id'],
  });
export type CreateIssueBody = z.infer<typeof createIssueBodySchema>;

/**
 * `PATCH /api/issues/{idOrKey}`: the fields to change, each one mutation of the registry (`issue.set_title`,
 * `issue.set_description`, `issue.set_status`, `issue.set_priority`, `issue.set_assignee`, `issue.set_due_date`,
 * `issue.set_parent`, `issue.set_cycle`, `issue.set_estimate`, `issue.set_milestone`, `issue.snooze`), run in that
 * order. `assignee_id: null` unassigns and `cycle_id: null` takes the
 * issue out of its cycle. A description is written against a version, so
 * a change made since is a `409` and nobody's text is lost.
 */
export const updateIssueBodySchema = z
  .strictObject({
    title: titleSchema.optional(),
    description: textSchema.optional(),
    /** The `description_version` the new text is based on. Required with `description`. */
    description_version: z.int().nonnegative().optional(),
    status: issueStatusSchema.optional(),
    /** A status of the issue's team, in place of `status`. */
    status_id: uuidSchema.optional(),
    priority: issuePrioritySchema.optional(),
    assignee_id: uuidSchema.nullable().optional(),
    due_date: dateSchema.nullable().optional(),
    parent_id: uuidSchema.nullable().optional(),
    cycle_id: uuidSchema.nullable().optional(),
    estimate: estimateSchema.nullable().optional(),
    milestone_id: uuidSchema.nullable().optional(),
    /** For an issue in triage: out of the queue until then, `null` brings it back. */
    snoozed_until: timestampSchema.nullable().optional(),
  })
  .refine((body) => !(body.status !== undefined && body.status_id !== undefined), {
    message: 'Name the status or the status_id, not both',
    path: ['status_id'],
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: 'Needs at least one field to change',
  })
  .refine((body) => (body.description === undefined) === (body.description_version === undefined), {
    message: 'description and description_version go together',
    path: ['description_version'],
  });
export type UpdateIssueBody = z.infer<typeof updateIssueBodySchema>;

/**
 * `POST /api/issues/{idOrKey}/comments` is `comment.create`. `parent_id`, the first comment of a thread, makes it a
 * reply; a reply can’t be replied to (`409`).
 */
export const createCommentBodySchema = z.strictObject({
  body: bodySchema,
  parent_id: uuidSchema.nullable().optional(),
});
export type CreateCommentBody = z.infer<typeof createCommentBodySchema>;

/** `PUT` (`comment.set_resolved` true) and `DELETE` (false) `/api/issues/{idOrKey}/comments/{commentId}/resolution`. */
export const issueCommentParamsSchema = z.object({ idOrKey: issueRefSchema, commentId: uuidSchema });
export type IssueCommentParams = z.infer<typeof issueCommentParamsSchema>;

/**
 * `PUT` (`reaction.add`) and `DELETE` (`reaction.remove`) `/api/issues/{idOrKey}/reactions/{emoji}`: the caller's own
 * reaction, on the description, or on the comment named by `comment_id`.
 */
export const issueReactionParamsSchema = z.object({ idOrKey: issueRefSchema, emoji: emojiSchema });
export type IssueReactionParams = z.infer<typeof issueReactionParamsSchema>;

/** The reactions of the target after the write. */
export const reactionListSchema = z.object({ reactions: z.array(reactionSummarySchema) });
export type ReactionList = z.infer<typeof reactionListSchema>;

/** `POST /api/issues/{idOrKey}/labels` is `issue.add_label`. */
export const addIssueLabelBodySchema = z.strictObject({ label_id: uuidSchema });
export type AddIssueLabelBody = z.infer<typeof addIssueLabelBodySchema>;

/**
 * `POST /api/issues/{idOrKey}/relations` is `issue_relation.add`, from the side of the issue in the path: `type`
 * `blocked_by` with `related_issue` `WEB-7` means WEB-7 blocks this issue. `related_issue` is a key or an id. Adding a
 * relation that exists is fine.
 */
export const addIssueRelationBodySchema = z.strictObject({
  type: issueRelationSideSchema,
  related_issue: issueRefSchema,
});
export type AddIssueRelationBody = z.infer<typeof addIssueRelationBodySchema>;

/** `POST /api/workspaces/{workspaceId}/labels` is `label.create`. A name used already, ignoring case, is a `409`. */
export const createLabelBodySchema = z
  .strictObject({
    name: syncNameSchema,
    color: labelColorSchema,
    description: labelDescriptionSchema.optional(),
    /** The group to make the label in. */
    parent_id: uuidSchema.nullable().optional(),
    /** `true` makes a group of labels instead of a label. */
    is_group: z.boolean().optional(),
  })
  .refine((body) => !body.is_group || !body.parent_id, { message: 'A group is in no group', path: ['parent_id'] });
export type CreateLabelBody = z.infer<typeof createLabelBodySchema>;

/** `POST /api/workspaces/{workspaceId}/teams/{teamId}/statuses` (#776): owners only, as in the team's settings. */
export const createTeamStatusBodySchema = z.strictObject({
  name: teamStatusNameSchema,
  category: workflowStatusSchema,
  color: labelColorSchema.nullable().optional(),
});
export type CreateTeamStatusBody = z.infer<typeof createTeamStatusBodySchema>;
export const workspaceTeamParamsSchema = z.object({ workspaceId: z.uuid(), teamId: z.uuid() });
export type WorkspaceTeamParams = z.infer<typeof workspaceTeamParamsSchema>;
