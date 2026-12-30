import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  type AddIssueRelationBody,
  addIssueRelationBodySchema,
  bodySchema,
  type CreateIssueBody,
  type CreateLabelBody,
  commentSchema,
  createCommentBodySchema,
  createIssueBodySchema,
  createLabelBodySchema,
  dateSchema,
  emojiSchema,
  estimateSchema,
  IDEMPOTENCY_KEY_MAX_LENGTH,
  ISSUE_API_RELATIONS_MAX,
  issueDetailSchema,
  issuePrioritySchema,
  issueRefSchema,
  issueRelationSideSchema,
  issueSchema,
  issueStatusSchema,
  labelColorSchema,
  labelRefSchema,
  reactionListSchema,
  syncNameSchema,
  textSchema,
  timestampSchema,
  titleSchema,
  type UpdateIssueBody,
  updateIssueBodySchema,
  uuidSchema,
} from '@thrustq/shared';
import { z } from 'zod';
import { ThrustqError } from '../api.js';
import type { Context } from '../context.js';
import { describeComment, describeIssue } from '../shape.js';
import { defineTool, type ToolSetup, WRITE, WRITE_IDEMPOTENT } from './helpers.js';
import { resolveIssueId } from './read.js';

const issueRef = issueRefSchema.describe('The issue key such as WEB-42, or its id');
const person = z
  .union([uuidSchema, z.literal('me')])
  .describe('A user_id from list_members, or "me" for the person this token acts as');
const idempotencyKey = z
  .string()
  .min(1)
  .max(IDEMPOTENCY_KEY_MAX_LENGTH)
  .regex(/^[\x21-\x7e]+$/, 'Printable characters without spaces')
  .optional()
  .describe(
    'Send the same key again to retry this call safely after a timeout: nothing is done twice. Make a new key for a different call: a used key with other arguments is refused',
  );

/** Checks a body with the shared schema, so a mistake is told to the agent before any request goes out. */
export function checked<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw new ThrustqError(
    `Not sent: ${result.error.issues.map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`).join('; ')}`,
  );
}

async function resolvePerson(ctx: Context, value: string | null | undefined): Promise<string | null | undefined> {
  if (value === 'me') return (await ctx.me()).userId;
  return value;
}

/** How many issues `set_issues_cycle` takes: under the writes a token may make in a minute. */
const CYCLE_ISSUES_MAX = 50;
/** An answer that every issue after this one would get too: no token for it, or no more writes this minute. */
const STOPS = new Set([401, 403, 429]);

export function registerWriteTools(server: McpServer, ctx: Context, setup: ToolSetup): void {
  defineTool(
    server,
    setup,
    'create_issue',
    {
      title: 'Create an issue',
      description:
        'Create an issue. Name where it goes: project_id (from list_projects), or team_id to use that team’s Triage project, or parent to make a sub-issue of another issue (it then goes to the parent’s project). ' +
        'Only title is otherwise needed. Write the description in Markdown. Answers the new issue with its key and URL.',
      inputSchema: {
        title: titleSchema,
        project_id: uuidSchema.optional(),
        team_id: uuidSchema.optional(),
        parent: issueRef.optional().describe('Make this a sub-issue of this issue (key or id)'),
        description: textSchema.optional().describe('Markdown'),
        status: issueStatusSchema
          .optional()
          .describe('Default: backlog, or triage where the team’s queue is on and you are not in the team'),
        status_id: uuidSchema
          .optional()
          .describe('A status of the project’s team (list_statuses: team_statuses), in place of status'),
        priority: issuePrioritySchema.optional(),
        assignee_id: person.nullable().optional(),
        label_ids: z.array(uuidSchema).max(100).optional().describe('Label ids from list_labels'),
        milestone_id: uuidSchema.nullable().optional().describe('A milestone of the project (get_project)'),
        due_date: dateSchema.nullable().optional().describe('YYYY-MM-DD'),
        cycle_id: uuidSchema
          .nullable()
          .optional()
          .describe('Put the issue in this cycle (list_cycles). It must be a cycle of the project’s team'),
        estimate: estimateSchema
          .nullable()
          .optional()
          .describe('A value of the team’s estimate scale (list_teams: estimate_scale)'),
        idempotency_key: idempotencyKey,
      },
      annotations: WRITE,
    },
    async (args) => {
      const { workspaceId } = await ctx.me();
      const links = await ctx.links();
      const body = checked<CreateIssueBody>(createIssueBodySchema, {
        title: args.title,
        project_id: args.project_id,
        team_id: args.team_id,
        description: args.description,
        status: args.status,
        status_id: args.status_id,
        priority: args.priority,
        assignee_id: await resolvePerson(ctx, args.assignee_id),
        label_ids: args.label_ids,
        milestone_id: args.milestone_id,
        due_date: args.due_date,
        cycle_id: args.cycle_id,
        estimate: args.estimate,
        parent_id: args.parent ? await resolveIssueId(ctx, args.parent) : undefined,
      });
      const issue = await ctx.api.send('POST', `/api/workspaces/${workspaceId}/issues`, issueSchema, {
        body,
        idempotencyKey: args.idempotency_key,
      });
      return describeIssue(issue, links);
    },
  );

  defineTool(
    server,
    setup,
    'update_issue',
    {
      title: 'Update an issue',
      description:
        'Change the title, description, priority, due date, estimate, parent, cycle, milestone, triage snooze or labels of an issue. Send only what changes. ' +
        'To change the description send the whole new text and the description_version you read with get_issue: if someone changed it since, the call fails and nothing is overwritten, so read the issue again and merge. ' +
        'Use set_issue_status for the status and assign_issue for the assignee. due_date, parent and cycle_id set to null clear them. cycle_id is a cycle of the issue’s team from list_cycles; the issue is in at most one cycle. estimate is a value of the team’s estimate_scale from list_teams (exponential 1, 2, 4, 8, 16; fibonacci and tshirt 1, 2, 3, 5, 8; linear 1 to 5); null clears it.',
      inputSchema: {
        issue: issueRef,
        title: titleSchema.optional(),
        description: textSchema.optional().describe('The whole new description, Markdown. Needs description_version'),
        description_version: z
          .int()
          .nonnegative()
          .optional()
          .describe('description_version from get_issue; required with description'),
        priority: issuePrioritySchema.optional(),
        due_date: dateSchema.nullable().optional().describe('YYYY-MM-DD, or null to clear'),
        parent: issueRef
          .nullable()
          .optional()
          .describe('Make this a sub-issue of this issue (key or id), or null to make it a top-level issue'),
        cycle_id: uuidSchema
          .nullable()
          .optional()
          .describe('Put the issue in this cycle (list_cycles), or null to take it out of its cycle'),
        estimate: estimateSchema
          .nullable()
          .optional()
          .describe('A value of the team’s estimate scale, or null to clear'),
        milestone_id: uuidSchema
          .nullable()
          .optional()
          .describe('Put the issue in this milestone of its project (get_project), or null'),
        snoozed_until: timestampSchema
          .nullable()
          .optional()
          .describe('Hide an issue in triage until then (ISO 8601 with offset), or null'),
        add_label_ids: z.array(uuidSchema).max(20).optional().describe('Label ids to add (list_labels)'),
        remove_label_ids: z.array(uuidSchema).max(20).optional().describe('Label ids to remove'),
      },
      annotations: WRITE_IDEMPOTENT,
    },
    async (args) => {
      const links = await ctx.links();
      const route = await ctx.issueRoute(args.issue);
      const labelRoute = await ctx.issueRoute(args.issue, '/labels');
      const fields = {
        title: args.title,
        description: args.description,
        description_version: args.description_version,
        priority: args.priority,
        due_date: args.due_date,
        parent_id:
          args.parent === undefined ? undefined : args.parent === null ? null : await resolveIssueId(ctx, args.parent),
        cycle_id: args.cycle_id,
        estimate: args.estimate,
        milestone_id: args.milestone_id,
        snoozed_until: args.snoozed_until,
      };
      const hasFields = Object.values(fields).some((value) => value !== undefined);
      const labels = [
        ...(args.add_label_ids ?? []).map((id) => ({ add: true, id })),
        ...(args.remove_label_ids ?? []).map((id) => ({ add: false, id })),
      ];
      if (!hasFields && labels.length === 0)
        throw new ThrustqError('Nothing to change: give at least one field to update.');
      if (args.description !== undefined && args.description_version === undefined) {
        throw new ThrustqError(
          'Not sent: description needs description_version. Read the issue with get_issue and send its description_version, so a change someone made meanwhile is not overwritten.',
        );
      }
      const patch = hasFields ? checked<UpdateIssueBody>(updateIssueBodySchema, fields) : undefined;

      const done: string[] = [];
      let issue: z.infer<typeof issueSchema> | undefined;
      try {
        if (patch) {
          issue = await ctx.api.send('PATCH', route.path, issueSchema, { body: patch, query: route.query });
          done.push('fields');
        }
        for (const label of labels) {
          issue = label.add
            ? await ctx.api.send('POST', labelRoute.path, issueSchema, {
                body: { label_id: label.id },
                query: labelRoute.query,
              })
            : await ctx.api.send('DELETE', `${labelRoute.path}/${label.id}`, issueSchema, { query: labelRoute.query });
          done.push(`${label.add ? 'added' : 'removed'} label ${label.id}`);
        }
      } catch (error) {
        if (error instanceof ThrustqError && done.length > 0) {
          throw new ThrustqError(
            `${error.message} Already applied before this failed: ${done.join(', ')}.`,
            error.status,
          );
        }
        throw error;
      }
      return describeIssue(issue as NonNullable<typeof issue>, links);
    },
  );

  defineTool(
    server,
    setup,
    'set_issue_status',
    {
      title: 'Set the status of an issue',
      description:
        'Move an issue to a status. Give status (triage, backlog, todo, in_progress, in_review, done, canceled or duplicate) for a category: an issue already in that category keeps its team status, any other gets the team’s first one there. Or give status_id for one of the team’s own statuses (list_statuses: team_statuses). Exactly one of the two.',
      inputSchema: { issue: issueRef, status: issueStatusSchema.optional(), status_id: uuidSchema.optional() },
      annotations: WRITE_IDEMPOTENT,
    },
    async (args) => {
      const links = await ctx.links();
      const route = await ctx.issueRoute(args.issue);
      const issue = await ctx.api.send('PATCH', route.path, issueSchema, {
        query: route.query,
        body: checked<UpdateIssueBody>(updateIssueBodySchema, { status: args.status, status_id: args.status_id }),
      });
      return describeIssue(issue, links);
    },
  );

  defineTool(
    server,
    setup,
    'assign_issue',
    {
      title: 'Assign an issue',
      description:
        'Assign an issue to a person, or unassign it with assignee_id null. The person must be a current member who can see the issue’s project. Use "me" for yourself.',
      inputSchema: { issue: issueRef, assignee_id: person.nullable() },
      annotations: WRITE_IDEMPOTENT,
    },
    async (args) => {
      const links = await ctx.links();
      const route = await ctx.issueRoute(args.issue);
      const issue = await ctx.api.send('PATCH', route.path, issueSchema, {
        query: route.query,
        body: { assignee_id: await resolvePerson(ctx, args.assignee_id) },
      });
      return describeIssue(issue, links);
    },
  );

  defineTool(
    server,
    setup,
    'add_comment',
    {
      title: 'Comment on an issue',
      description:
        'Add a comment (Markdown) to an issue, or a reply to one of its comments. It is written as the person this token acts as.',
      inputSchema: {
        issue: issueRef,
        body: bodySchema.describe('The comment, Markdown'),
        parent_id: uuidSchema
          .optional()
          .describe(
            'To reply: the id of the thread’s first comment. Threads are one level deep, so for a reply to a reply pass the parent_id that reply has',
          ),
        idempotency_key: idempotencyKey,
      },
      annotations: WRITE,
    },
    async (args) => {
      const body = checked(createCommentBodySchema, { body: args.body, parent_id: args.parent_id });
      const route = await ctx.issueRoute(args.issue, '/comments');
      const comment = await ctx.api.send('POST', route.path, commentSchema, {
        body,
        query: route.query,
        idempotencyKey: args.idempotency_key,
      });
      return { issue: args.issue, comment: describeComment(comment) };
    },
  );

  defineTool(
    server,
    setup,
    'resolve_comment',
    {
      title: 'Resolve or reopen a comment thread',
      description:
        'Resolve a comment thread of an issue, or reopen it with resolved: false. A thread is named by its first comment (not a reply). Repeating it changes nothing. Answers that comment.',
      inputSchema: {
        issue: issueRef,
        comment_id: uuidSchema.describe('The id of the thread’s first comment (list_comments)'),
        resolved: z.boolean().optional().describe('Default true. false reopens the thread'),
      },
      annotations: WRITE_IDEMPOTENT,
    },
    async (args) => {
      const route = await ctx.issueRoute(args.issue, `/comments/${encodeURIComponent(args.comment_id)}/resolution`);
      const method = args.resolved === false ? 'DELETE' : 'PUT';
      const comment = await ctx.api.send(method, route.path, commentSchema, { query: route.query });
      return { issue: args.issue, comment: describeComment(comment) };
    },
  );

  for (const [name, method, title, description] of [
    [
      'add_reaction',
      'PUT',
      'React with an emoji',
      'Add your emoji reaction to a comment, or without comment_id to the issue’s description. Repeating it changes nothing. Answers the reactions there.',
    ],
    [
      'remove_reaction',
      'DELETE',
      'Remove your emoji reaction',
      'Take your own emoji reaction off a comment, or without comment_id off the issue’s description. One that is not there changes nothing. Answers the reactions there.',
    ],
  ] as const) {
    defineTool(
      server,
      setup,
      name,
      {
        title,
        description,
        inputSchema: {
          issue: issueRef,
          emoji: emojiSchema.describe('One emoji, such as 👍'),
          comment_id: uuidSchema.optional().describe('The comment (list_comments). Leave out for the description'),
        },
        annotations: WRITE_IDEMPOTENT,
      },
      async (args) => {
        const route = await ctx.issueRoute(args.issue, `/reactions/${encodeURIComponent(args.emoji)}`);
        const { reactions } = await ctx.api.send(method, route.path, reactionListSchema, {
          query: { ...route.query, comment_id: args.comment_id },
        });
        return {
          issue: args.issue,
          ...(args.comment_id && { comment_id: args.comment_id }),
          reactions: reactions.map(({ emoji, count, users }) => ({
            emoji,
            count,
            by: users.map((user) => ({ id: user.id, name: user.name })),
          })),
        };
      },
    );
  }

  const relationType = issueRelationSideSchema.describe(
    'How the issue reads the relation: blocks (it blocks the other), blocked_by (the other blocks it), related, duplicate_of (it is a duplicate of the other) or duplicated_by (the other is a duplicate of it)',
  );

  defineTool(
    server,
    setup,
    'add_relation',
    {
      title: 'Relate two issues',
      description:
        'Relate an issue to another one: it blocks it, is blocked by it, is related to it, is a duplicate of it, or is duplicated by it. Both issues must be ones you can see, in the same workspace and in projects that are not archived. ' +
        'Adding a relation that already exists changes nothing. Marking a duplicate does not close it: use set_issue_status with duplicate for that. Answers the issue with all its relations.',
      inputSchema: {
        issue: issueRef,
        type: relationType,
        related_issue: issueRef.describe('The other issue, key such as WEB-7 or id'),
      },
      annotations: WRITE_IDEMPOTENT,
    },
    async (args) => {
      const links = await ctx.links();
      const body = checked<AddIssueRelationBody>(addIssueRelationBodySchema, {
        type: args.type,
        related_issue: args.related_issue,
      });
      const route = await ctx.issueRoute(args.issue, '/relations');
      const issue = await ctx.api.send('POST', route.path, issueSchema, { body, query: route.query });
      return describeIssue(issue, links);
    },
  );

  defineTool(
    server,
    setup,
    'remove_relation',
    {
      title: 'Remove a relation',
      description:
        'Remove the relation of one kind between two issues, named the way add_relation names it (issue, type as that issue reads it, related_issue). ' +
        'If there is no such relation nothing changes and the answer says removed: false. Answers the issue with its remaining relations.',
      inputSchema: {
        issue: issueRef,
        type: relationType,
        related_issue: issueRef.describe('The other issue, key such as WEB-7 or id'),
      },
      annotations: WRITE_IDEMPOTENT,
    },
    async (args) => {
      const links = await ctx.links();
      const route = await ctx.issueRoute(args.issue);
      const otherId = await resolveIssueId(ctx, args.related_issue);
      const current = await ctx.api.get(route.path, issueDetailSchema, {
        ...route.query,
        comments_limit: 1,
        activity_limit: 1,
      });
      const relation = current.relations.find((entry) => entry.type === args.type && entry.issue.id === otherId);
      if (!relation && current.relations.length >= ISSUE_API_RELATIONS_MAX) {
        // The API lists at most this many (oldest first): a relation that is not in a full list may still exist.
        throw new ThrustqError(
          'This issue has more relations than the API lists, so this one cannot be found. Remove it in the Thrustq web app.',
        );
      }
      if (!relation) return { ...describeIssue(current, links), removed: false };
      const issue = await ctx.api.send('DELETE', `${route.path}/relations/${relation.id}`, issueSchema, {
        query: route.query,
      });
      return { ...describeIssue(issue, links), removed: true };
    },
  );

  defineTool(
    server,
    setup,
    'create_label',
    {
      title: 'Create a label',
      description:
        'Make a label in the workspace, so that create_issue and update_issue can use it. Needs a name and a colour (red, blue, purple, orange or green). ' +
        'Names are compared ignoring case: if a label with this name exists already nothing is made and the answer says so (find its id with list_labels). Answers the new label with its id.',
      inputSchema: {
        name: syncNameSchema.describe('The label name, 1 to 80 characters'),
        color: labelColorSchema,
        idempotency_key: idempotencyKey,
      },
      annotations: WRITE,
    },
    async (args) => {
      const { workspaceId } = await ctx.me();
      const body = checked<CreateLabelBody>(createLabelBodySchema, { name: args.name, color: args.color });
      try {
        return await ctx.api.send('POST', `/api/workspaces/${workspaceId}/labels`, labelRefSchema, {
          body,
          idempotencyKey: args.idempotency_key,
        });
      } catch (error) {
        // A 409 can also be about the idempotency key: only the API's own words say the name is taken.
        if (
          error instanceof ThrustqError &&
          error.status === 409 &&
          error.message.includes('A label with this name exists')
        ) {
          throw new ThrustqError(
            `A label named "${body.name}" exists already (label names are compared ignoring case), so none was made. Use list_labels to find its id.`,
            409,
          );
        }
        throw error;
      }
    },
  );

  defineTool(
    server,
    setup,
    'set_issues_cycle',
    {
      title: 'Add issues to a cycle',
      description:
        `Put up to ${CYCLE_ISSUES_MAX} issues in a cycle (list_cycles), or take them out of theirs with cycle_id null. Each issue must be of the cycle’s team. ` +
        'Answers the keys that are now there and, for any other, why not: one refusal does not stop the rest.',
      inputSchema: {
        cycle_id: uuidSchema.nullable().describe('From list_cycles; null takes the issues out of their cycle'),
        issues: z.array(issueRef).min(1).max(CYCLE_ISSUES_MAX),
      },
      annotations: WRITE_IDEMPOTENT,
    },
    async (args) => {
      const body = checked<UpdateIssueBody>(updateIssueBodySchema, { cycle_id: args.cycle_id });
      const issues = [...new Set(args.issues)];
      const changed: string[] = [];
      const failed: { issue: string; error: string }[] = [];
      let notTried: string[] = [];
      for (const [index, ref] of issues.entries()) {
        try {
          const { path, query } = await ctx.issueRoute(ref);
          const issue = await ctx.api.send('PATCH', path, issueSchema, { body, query });
          changed.push(issue.key);
        } catch (error) {
          if (!(error instanceof ThrustqError)) throw error;
          const stops = error.status !== undefined && STOPS.has(error.status);
          // With nothing done, a refusal of the token is the answer of the whole call.
          if (stops && changed.length === 0 && failed.length === 0) throw error;
          failed.push({ issue: ref, error: error.message });
          if (stops) {
            notTried = issues.slice(index + 1);
            break;
          }
        }
      }
      return { changed, failed, not_tried: notTried };
    },
  );
}
