import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  activityEntrySchema,
  type Comment,
  commentPageSchema,
  cycleLabel,
  cycleListSchema,
  cycleStage,
  ISSUE_API_PAGE_MAX,
  issueDetailSchema,
  issueFilterSchema,
  issuePageSchema,
  issuePrioritySchema,
  issueRefSchema,
  issueSortSchema,
  issueStatusSchema,
  isTimeZone,
  labelListSchema,
  memberListSchema,
  projectListSchema,
  searchResultSchema,
  statusListSchema,
  teamListSchema,
  timeZoneSchema,
  utcDate,
  uuidSchema,
} from '@thrustq/shared';
import { z } from 'zod';
import { ThrustqError } from '../api.js';
import type { Context } from '../context.js';
import { describeComment, describeIssue, partToken, summarizeIssue, TEXT_MAX, textPart } from '../shape.js';
import { DEFAULT_LIMIT, defineTool, MAX_LIMIT, pageOf, READ_ONLY, type ToolSetup } from './helpers.js';
import { memberIds } from './organization.js';

const issueRef = issueRefSchema.describe('The issue key such as WEB-42 (any key it ever had works), or its id');
const limit = z
  .int()
  .min(1)
  .max(MAX_LIMIT)
  .optional()
  .describe(
    `How many to return, 1 to ${MAX_LIMIT} (default ${DEFAULT_LIMIT} for issues and comments, ${MAX_LIMIT} otherwise)`,
  );
const cursor = z
  .string()
  .min(1)
  .max(512)
  .optional()
  .describe('next_cursor of the previous answer, to get the next page');
const listLimit = limit.describe(`How many to return, 1 to ${MAX_LIMIT} (default ${MAX_LIMIT})`);
const csv = (values: readonly string[] | undefined) => (values?.length ? values.join(',') : undefined);

/** The IANA name of the time zone this machine is set to, when it has a usable one. */
function machineTimeZone(): string | undefined {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return zone && isTimeZone(zone) ? zone : undefined;
}

/** How many of the comments, from the first, hold no more than `TEXT_MAX` characters together. At least one. */
function commentsThatFit(comments: readonly Comment[]): number {
  let total = 0;
  const over = comments.findIndex((comment) => {
    total += comment.body.length;
    return total > TEXT_MAX;
  });
  return over === -1 ? comments.length : Math.max(1, over);
}

/** A comment of `get_issue`: one that alone is too long is cut, and says so. */
function describeBounded(comment: Comment) {
  const described = describeComment(comment);
  const part = textPart(comment.body, 0);
  if (part.next_offset === null) return described;
  return {
    ...described,
    body: part.text,
    body_cut: { total_length: comment.body.length, note: 'list_comments gives the whole text of this comment.' },
  };
}

/**
 * What `get_issue` reads of the Activity. `kind` is left out on purpose: only a `cycle_rollover` entry has a `rollover`,
 * and a kind this build does not know yet must not fail the whole read.
 */
const rolloverPageSchema = z.object({
  items: z.array(activityEntrySchema.pick({ rollover: true, created_at: true })),
  next_cursor: z.string().nullable(),
});
const issueWithRolloversSchema = issueDetailSchema.extend({ activity: rolloverPageSchema });

/** The most pages of Activity one `get_issue` reads. */
const ACTIVITY_PAGES_MAX = 10;

/**
 * The cycle rollovers of an issue, oldest first. The API pages the Activity oldest first and cannot filter it by kind,
 * so every page is read: a rollover is usually among the newest entries. A later page that fails does not fail
 * `get_issue`: the issue is already read, so it answers the rollovers it has and says they are incomplete.
 */
async function readRollovers(ctx: Context, ref: string, first: z.infer<typeof rolloverPageSchema>) {
  const items = [...first.items];
  let cursor = first.next_cursor;
  for (let pages = 1; cursor !== null && pages < ACTIVITY_PAGES_MAX; pages++) {
    const route = await ctx.issueRoute(ref, '/activity');
    let page: z.infer<typeof rolloverPageSchema>;
    try {
      page = await ctx.api.get(route.path, rolloverPageSchema, { ...route.query, limit: ISSUE_API_PAGE_MAX, cursor });
    } catch (error) {
      if (!(error instanceof ThrustqError)) throw error;
      break;
    }
    items.push(...page.items);
    cursor = page.next_cursor;
  }
  return {
    rollovers: items.flatMap(({ rollover, created_at }) => (rollover ? [{ at: created_at, text: rollover.text }] : [])),
    // Said only when true: a cursor is left, at the cap or after a failed page, so the newest rollovers may be missing.
    ...(cursor === null ? {} : { rollovers_incomplete: true }),
  };
}

export function registerReadTools(server: McpServer, ctx: Context, setup: ToolSetup): void {
  defineTool(
    server,
    setup,
    'list_issues',
    {
      title: 'List issues',
      description:
        'List issues you can see, newest changes first, with optional filters (all of them must match). Returns key, title, status, priority, assignee, labels, project, parent, cycle and a URL, no descriptions: use get_issue for the text. ' +
        'Use assignee_id "me" for your own issues, and cycle "current" for the issues of the cycles that are running now (list_cycles has the ids of the others). For more than "all of these": filter takes {version: 2, match: "all" | "any", conditions: [{field, op, values}]} with field status, priority, label, assignee, creator, project, cycle, due_date, created or updated and op is_any_of, is_none_of, is_empty or is_not_empty (is_empty and is_not_empty have no values; null in assignee values is unassigned). Values: creator user ids from list_members; cycle "current", "upcoming" or a cycle id from list_cycles, and is_empty is no cycle; due_date "overdue" or "due_this_week", and is_empty is no due date; created and updated "last_24h", "last_7d" or "last_30d". Dates are read on the calendar of time_zone (an IANA name such as Europe/Warsaw; the zone of this machine when you send a filter and leave it out). For brackets, "A and (B or C)", or the fields team, milestone, parent (an issue id) and relation (blocked, blocking, related, duplicate, has_sub_issues), or a date range such as "2026-01-01..2026-01-31" on due_date, created or updated, use version 3, which also takes groups: [{match, conditions, groups}]. It is joined with the other filters by AND. Examples: not Done: {version: 2, match: "all", conditions: [{field: "status", op: "is_none_of", values: ["done", "canceled"]}]}; no label or label Bug: {version: 2, match: "any", conditions: [{field: "label", op: "is_empty"}, {field: "label", op: "is_any_of", values: ["<Bug id>"]}]}; overdue and not Done: {version: 2, match: "all", conditions: [{field: "due_date", op: "is_any_of", values: ["overdue"]}, {field: "status", op: "is_none_of", values: ["done", "canceled"]}]}. Ids for team_id, project_id, label_id and assignee_id come from list_teams, list_projects, list_labels and list_members. A page is at most 50 issues; pass next_cursor as cursor for more.',
      inputSchema: {
        team_id: z.array(uuidSchema).max(20).optional().describe('Only issues in these teams'),
        project_id: z.array(uuidSchema).max(20).optional().describe('Only issues in these projects'),
        status: z.array(issueStatusSchema).max(8).optional().describe('Only these statuses'),
        priority: z.array(issuePrioritySchema).max(5).optional().describe('Only these priorities'),
        assignee_id: z
          .array(z.union([uuidSchema, z.literal('me'), z.literal('none')]))
          .max(20)
          .optional()
          .describe('Assigned to these people; "me" is you, "none" is unassigned'),
        label_id: z.array(uuidSchema).max(20).optional().describe('Issues with any of these labels'),
        filter: issueFilterSchema
          .optional()
          .describe(
            'All or any of up to 20 conditions, each "is any of", "is none of", "is empty" or "is not empty". Version 2 is one level on the status, priority, label, assignee, creator, project, cycle, due date, created or updated of an issue; version 3 adds groups, date ranges and the team, milestone, parent and relation fields',
          ),
        time_zone: timeZoneSchema
          .optional()
          .describe(
            'The time zone (IANA name) whose calendar "overdue" and "due_this_week" in filter are read on; this machine\'s zone when you send a filter and leave it out',
          ),
        cycle: z
          .union([uuidSchema, z.literal('current'), z.literal('none')])
          .optional()
          .describe(
            'Only issues in this cycle: a cycle id from list_cycles, "current" for the cycles running today, or "none" for issues in no cycle',
          ),
        view_id: uuidSchema
          .optional()
          .describe('A saved view (list_views): its filters and sorting apply, joined with the others by AND'),
        parent: issueRef.optional().describe('Only the sub-issues of this issue (key or id)'),
        only_top_level: z.boolean().optional().describe('Only issues that are not sub-issues'),
        q: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .optional()
          .describe('Words (at most 8) that must all be in the title or description'),
        sort: issueSortSchema
          .optional()
          .describe('updated_at (default), created_at, priority, due_date or sla (nearest running deadline first)'),
        order: z.enum(['asc', 'desc']).optional(),
        limit,
        cursor,
      },
      annotations: READ_ONLY,
    },
    async (args) => {
      const { workspaceId } = await ctx.me();
      const links = await ctx.links();
      let parentId: string | undefined;
      if (args.parent) parentId = await resolveIssueId(ctx, args.parent);
      else if (args.only_top_level) parentId = 'none';
      const page = await ctx.api.get(`/api/workspaces/${workspaceId}/issues`, issuePageSchema, {
        team_id: csv(args.team_id),
        project_id: csv(args.project_id),
        status: csv(args.status),
        priority: csv(args.priority),
        assignee_id: csv(args.assignee_id),
        label_id: csv(args.label_id),
        filter: args.filter ? JSON.stringify(args.filter) : undefined,
        // A filter can hold a date: read it on the calendar of the person, which is this machine's (the server is local).
        time_zone: args.time_zone ?? (args.filter ? machineTimeZone() : undefined),
        parent_id: parentId,
        cycle: args.cycle,
        view_id: args.view_id,
        q: args.q,
        sort: args.sort,
        order: args.order,
        limit: args.limit ?? DEFAULT_LIMIT,
        cursor: args.cursor,
      });
      return { items: page.items.map((issue) => summarizeIssue(issue, links)), next_cursor: page.next_cursor };
    },
  );

  defineTool(
    server,
    setup,
    'get_issue',
    {
      title: 'Get an issue',
      description:
        'Read one issue: its fields, description (Markdown), sub-issues and the first comments (oldest first). ' +
        'rollovers says when the cycle job moved it to another cycle, oldest first. ' +
        'description_version is what update_issue needs to change the description. For more comments use list_comments. ' +
        'A long description comes in parts (description_part): for the next one pass its next_offset as description_offset and its next_token as description_token. If the description changed in between, the call is refused and you read it again from the start. The description_version for update_issue comes with the last part.',
      inputSchema: {
        issue: issueRef,
        comments_limit: limit.describe(`How many comments to include, 1 to ${MAX_LIMIT} (default 20)`),
        description_offset: z
          .int()
          .nonnegative()
          .optional()
          .describe('Where the part of a long description starts: description_part.next_offset of the last answer'),
        description_token: z
          .string()
          .max(64)
          .optional()
          .describe('Needed with description_offset: description_part.next_token of the last answer'),
      },
      annotations: READ_ONLY,
    },
    async (args) => {
      const offset = args.description_offset ?? 0;
      if (offset > 0 && args.description_token === undefined) {
        throw new ThrustqError(
          'description_offset needs description_token: pass description_part.next_token of the part before.',
        );
      }
      const links = await ctx.links();
      const route = await ctx.issueRoute(args.issue);
      const detail = await ctx.api.get(route.path, issueWithRolloversSchema, {
        ...route.query,
        comments_limit: args.comments_limit ?? 20,
        activity_limit: ISSUE_API_PAGE_MAX,
      });
      if (offset > 0 && args.description_token !== partToken(detail.description, offset)) {
        // No version and no new token here: either would let the parts read so far be joined to another text.
        throw new ThrustqError(
          'This part cannot be read: the description changed while you were reading it, or description_offset and description_token are not the ones of the last answer. Drop the parts you have and call get_issue again without description_offset.',
        );
      }
      let comments = detail.comments;
      const fit = commentsThatFit(comments.items);
      if (fit < comments.items.length) {
        // Too much text: take a shorter page, so that next_cursor goes on right after what is answered.
        const page = await ctx.issueRoute(args.issue, '/comments');
        comments = await ctx.api.get(page.path, commentPageSchema, { ...page.query, limit: fit });
      }
      return {
        ...describeIssue(detail, links, offset),
        ...(await readRollovers(ctx, args.issue, detail.activity)),
        comments: { items: comments.items.map(describeBounded), next_cursor: comments.next_cursor },
      };
    },
  );

  defineTool(
    server,
    setup,
    'list_comments',
    {
      title: 'List the comments of an issue',
      description:
        'Read the comments of one issue, oldest first, a page at a time. Pass next_cursor as cursor for the next page.',
      inputSchema: { issue: issueRef, limit, cursor },
      annotations: READ_ONLY,
    },
    async (args) => {
      const route = await ctx.issueRoute(args.issue, '/comments');
      const page = await ctx.api.get(route.path, commentPageSchema, {
        ...route.query,
        limit: args.limit ?? DEFAULT_LIMIT,
        cursor: args.cursor,
      });
      return { items: page.items.map(describeComment), next_cursor: page.next_cursor };
    },
  );

  defineTool(
    server,
    setup,
    'search_issues',
    {
      title: 'Search issues',
      description:
        'Search issues like the command menu of the web app: by key (WEB-42, 42), then words in the title, the description and the comments. Best hits first. A hit from the description or a comment has a snippet. Case and accents do not count, and when few issues have the words as typed, ones with a typo follow. At most 8 words. Narrow with status:done, assignee:me (or a name, or none), label:bug and project:WEB, quoted when a value has spaces (label:"needs design"); filters work without words. Use list_issues with filters for anything else.',
      inputSchema: { q: z.string().trim().min(1).max(200).describe('What to look for'), limit },
      annotations: READ_ONLY,
    },
    async (args) => {
      const { workspaceId } = await ctx.me();
      const links = await ctx.links();
      const result = await ctx.api.get(`/api/workspaces/${workspaceId}/search`, searchResultSchema, {
        q: args.q,
        limit: args.limit ?? DEFAULT_LIMIT,
      });
      return {
        items: result.items.map((hit) => ({
          ...summarizeIssue(hit.issue, links),
          // The ranges mark words for a screen; an agent reads the snippet.
          match: hit.match && { field: hit.match.field, snippet: hit.match.snippet },
          moved_from: hit.moved_from,
        })),
      };
    },
  );

  defineTool(
    server,
    setup,
    'list_projects',
    {
      title: 'List projects',
      description:
        'List the projects you can see, with the id and prefix (the WEB of WEB-42) that other tools need. Each team also has a Triage project: list_teams gives its id.',
      inputSchema: {
        team_id: uuidSchema.optional().describe('Only the projects of this team'),
        limit: listLimit,
        cursor,
      },
      annotations: READ_ONLY,
    },
    async (args) => {
      const { workspaceId } = await ctx.me();
      const { projects } = await ctx.api.get(`/api/workspaces/${workspaceId}/projects`, projectListSchema, {
        team_id: args.team_id,
      });
      return pageOf(
        projects.map((p) => ({
          id: p.id,
          prefix: p.prefix,
          name: p.name,
          team_id: p.team_id,
          access: p.access,
          archived: p.archived,
        })),
        args.limit,
        args.cursor,
      );
    },
  );

  defineTool(
    server,
    setup,
    'list_cycles',
    {
      title: 'List cycles',
      description:
        'List the cycles (sprints) of the teams you can see, newest first within a team, with the id that list_issues (cycle), create_issue and update_issue (cycle_id) take. ' +
        'A cycle runs for whole days in UTC, the last day included; current is true while today is in it, and state says past, current or upcoming. Teams that have not turned cycles on have none. Without team_id you get every team you see. get_cycle_progress says how far one is.',
      inputSchema: {
        team_id: z.array(uuidSchema).max(20).optional().describe('Only the cycles of these teams (list_teams)'),
        current: z
          .boolean()
          .optional()
          .describe('true: only the cycles running today; false: only the others; leave out for all'),
        state: z
          .enum(['past', 'current', 'upcoming'])
          .optional()
          .describe('Only the finished, the running or the coming cycles; leave out for all'),
        limit: listLimit,
        cursor,
      },
      annotations: READ_ONLY,
    },
    async (args) => {
      const { workspaceId } = await ctx.me();
      const { cycles } = await ctx.api.get(`/api/workspaces/${workspaceId}/cycles`, cycleListSchema, {
        team_id: csv(args.team_id),
        current: args.current === undefined ? undefined : String(args.current),
        state: args.state,
      });
      const today = utcDate(new Date());
      return pageOf(
        cycles.map((c) => ({
          id: c.id,
          team_id: c.team_id,
          number: c.number,
          name: c.name,
          label: cycleLabel(c),
          starts_on: c.starts_on,
          ends_on: c.ends_on,
          current: c.current,
          state: c.current ? 'current' : cycleStage(c, today) === 'upcoming' ? 'upcoming' : 'past',
        })),
        args.limit,
        args.cursor,
      );
    },
  );

  defineTool(
    server,
    setup,
    'list_teams',
    {
      title: 'List teams',
      description:
        'List the teams you can see. access is private (members and owners) or public, parent_id the team a sub-team is part of. triage_project_id is the team’s Triage project, where create_issue puts an issue when you give only team_id. estimate_scale says which estimates its issues take (none means no estimates).',
      inputSchema: { limit: listLimit, cursor },
      annotations: READ_ONLY,
    },
    async (args) => {
      const { workspaceId } = await ctx.me();
      const { teams } = await ctx.api.get(`/api/workspaces/${workspaceId}/teams`, teamListSchema);
      return pageOf(
        teams.map((t) => ({
          id: t.id,
          name: t.name,
          triage_project_id: t.default_project_id,
          estimate_scale: t.estimate_scale,
          access: t.access,
          parent_id: t.parent_id,
        })),
        args.limit,
        args.cursor,
      );
    },
  );

  defineTool(
    server,
    setup,
    'list_members',
    {
      title: 'List workspace members',
      description:
        'List the people in the workspace, with the user_id that assign_issue and the assignee filters take. email is given only for a member who has no name. With team_id or project_id, only the members of that team or private project: owners see everything without being listed, and a public project has no list of its own.',
      inputSchema: {
        team_id: uuidSchema.optional().describe('Only the members of this team'),
        project_id: uuidSchema.optional().describe('Only the members of this private project'),
        limit: listLimit,
        cursor,
      },
      annotations: READ_ONLY,
    },
    async (args) => {
      const { workspaceId } = await ctx.me();
      const { members } = await ctx.api.get(`/api/workspaces/${workspaceId}/members`, memberListSchema);
      const { team_id, project_id } = args;
      const only =
        team_id === undefined && project_id === undefined ? null : await memberIds(ctx, { team_id, project_id });
      const listed = members.filter((m) => only === null || only.has(m.user_id));
      return pageOf(
        listed.map((m) => ({
          user_id: m.user_id,
          name: m.name,
          role: m.role,
          ...(m.name === null ? { email: m.email } : {}),
        })),
        args.limit,
        args.cursor,
      );
    },
  );

  defineTool(
    server,
    setup,
    'list_labels',
    {
      title: 'List labels',
      description:
        'List the labels of the workspace, with the id that create_issue and update_issue take. One with is_group true is a label group: its id can’t be put on an issue. An issue has at most one label of a group (parent_id), so adding another one replaces it.',
      inputSchema: { limit: listLimit, cursor },
      annotations: READ_ONLY,
    },
    async (args) => {
      const { workspaceId } = await ctx.me();
      const { labels } = await ctx.api.get(`/api/workspaces/${workspaceId}/labels`, labelListSchema);
      return pageOf(labels, args.limit, args.cursor);
    },
  );

  defineTool(
    server,
    setup,
    'list_statuses',
    {
      title: 'List statuses',
      description:
        'List the statuses an issue can have, in workflow order, with their display names, and the priorities, highest first. ' +
        'The ids are the values that list_issues (status, priority), create_issue and set_issue_status take. These six are the categories; team_statuses lists the statuses of each team you can see, with their ids (status_id) and names.',
      inputSchema: {},
      annotations: READ_ONLY,
    },
    async () => {
      const { workspaceId } = await ctx.me();
      return ctx.api.get(`/api/workspaces/${workspaceId}/statuses`, statusListSchema);
    },
  );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The id of an issue named by its key or id. A key is looked up, since the API takes only ids in a body. */
export async function resolveIssueId(ctx: Context, ref: string): Promise<string> {
  if (UUID.test(ref)) return ref;
  const route = await ctx.issueRoute(ref);
  const issue = await ctx.api.get(route.path, issueDetailSchema, {
    ...route.query,
    comments_limit: 1,
    activity_limit: 1,
  });
  return issue.id;
}
