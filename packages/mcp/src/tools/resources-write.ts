import { randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import {
  ATTACHMENT_MAX_BYTES,
  attachmentMarkdown,
  attachmentSchema,
  bodySchema,
  commentSchema,
  createDashboardBodySchema,
  createDocumentBodySchema,
  createDocumentCommentBodySchema,
  createInitiativeBodySchema,
  createMilestoneBodySchema,
  createStatusUpdateBodySchema,
  createTeamStatusBodySchema,
  createTemplateBodySchema,
  createViewBodySchema,
  cycleDetailSchema,
  dashboardSchema,
  deletedSchema,
  documentCommentSchema,
  documentSchema,
  doneSchema,
  editStatusUpdateBodySchema,
  emojiSchema,
  IDEMPOTENCY_KEY_MAX_LENGTH,
  initiativeDetailSchema,
  initiativeSchema,
  initiativeUpdateSchema,
  issueSchema,
  labelRowSchema,
  milestoneSchema,
  moveDocumentBodySchema,
  projectDetailSchema,
  projectOverviewBodySchema,
  projectUpdateCommentSchema,
  projectUpdateSchema,
  reminderSchema,
  reorderTeamStatusesBodySchema,
  subscriptionSchema,
  teamDetailSchema,
  teamStatusListSchema,
  teamStatusRefSchema,
  teamStatusSchema,
  templateSchema,
  timestampSchema,
  updateCycleBodySchema,
  updateDashboardBodySchema,
  updateDocumentBodySchema,
  updateInitiativeBodySchema,
  updateLabelBodySchema,
  updateMilestoneBodySchema,
  updateTeamSettingsBodySchema,
  updateTeamStatusBodySchema,
  updateTemplateBodySchema,
  updateViewBodySchema,
  uuidSchema,
  viewSchema,
} from '@thrustq/shared';
import { z } from 'zod';
import { ThrustqError } from '../api.js';
import type { Context } from '../context.js';
import { clipped, describeComment, describeIssue } from '../shape.js';
import { DESTRUCTIVE, defineTool, type ToolSetup, WRITE, WRITE_IDEMPOTENT } from './helpers.js';
import { attachmentsRoute, issueRef } from './resources.js';
import { checked } from './write.js';

// The write tools for everything around issues (#713). Each is one call of the issue API, which runs the mutation the
// web app runs, so the person's role decides what works.

const key = z
  .string()
  .min(1)
  .max(IDEMPOTENCY_KEY_MAX_LENGTH)
  .regex(/^[\x21-\x7e]+$/, 'Printable characters without spaces')
  .optional()
  .describe('Send the same key again to retry this call safely: nothing is done twice. A new key for a new call');

/** The id a `save_` tool takes: with it the row is changed, without it a new one is made. */
const existing = (what: string) => uuidSchema.optional().describe(`The ${what} to change; leave out to make one`);

/** The fields of a shared body schema as a tool's input, each optional: the schema itself is checked on the call. */
function optional<Shape extends z.ZodRawShape>(schema: z.ZodObject<Shape>) {
  return schema.partial().shape;
}

/** The arguments that were given, without the ones that say where to send them. */
function bodyOf(args: object, ...route: string[]): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(args).filter(([name, value]) => value !== undefined && !route.includes(name)),
  );
}

function required<T>(value: T | undefined, name: string): T {
  if (value === undefined) throw new ThrustqError(`Not sent: ${name} is needed to make a new one.`);
  return value;
}

/** The second request of a creation. When it fails, the row is there already, and the error has to say so. */
async function afterwards<T>(what: string, id: string, change: () => Promise<T>): Promise<T> {
  try {
    return await change();
  } catch (error) {
    if (!(error instanceof ThrustqError)) throw error;
    throw new ThrustqError(
      `The ${what} was made, with id ${id}, but the rest was not applied. Change it with that id rather than making another. ${error.message}`,
      error.status,
    );
  }
}

export function registerResourceWriteTools(server: McpServer, ctx: Context, setup: ToolSetup): void {
  const workspace = async (suffix: string) => `/api/workspaces/${(await ctx.me()).workspaceId}${suffix}`;
  const tool = <Shape extends z.ZodRawShape>(
    name: string,
    title: string,
    description: string,
    inputSchema: Shape,
    annotations: ToolAnnotations,
    handler: (args: z.infer<z.ZodObject<Shape>>) => Promise<unknown>,
  ) => defineTool(server, setup, name, { title, description, inputSchema, annotations }, handler);

  /** Sends `body`, checked first with the shared schema, and answers the row with its long texts cut. */
  async function send<T>(
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    answer: z.ZodType<T>,
    options: { body?: unknown; schema?: z.ZodType; idempotencyKey?: string; query?: Record<string, string> } = {},
  ): Promise<T> {
    const body = options.schema ? checked(options.schema, options.body) : options.body;
    return clipped(
      await ctx.api.send(method, path, answer, {
        body,
        idempotencyKey: options.idempotencyKey,
        query: options.query,
      }),
    );
  }

  /** A write of a document answers what it is now, not its text: `get_document` reads that. */
  async function sendDocument(
    method: 'POST' | 'PUT' | 'PATCH',
    path: string,
    options: { body?: unknown; schema?: z.ZodType; idempotencyKey?: string } = {},
  ) {
    const { content: _content, content_version, ...document } = await send(method, path, documentSchema, options);
    // The version goes out only to who sent the whole text, so nobody overwrites a text they never read.
    const wrote = (options.body as { content?: unknown } | undefined)?.content !== undefined;
    return wrote ? { ...document, content_version } : document;
  }

  tool(
    'update_project',
    'Edit a project',
    'Change a project’s description, icon, color, status, priority, lead or dates, or its name (owners and admins only; the prefix never changes). null clears a field.',
    { project_id: uuidSchema, ...optional(z.object(projectOverviewBodySchema.shape)) },
    WRITE_IDEMPOTENT,
    async (args) =>
      send('PATCH', `/api/projects/${args.project_id}`, projectDetailSchema, {
        body: bodyOf(args, 'project_id'),
        schema: projectOverviewBodySchema,
      }),
  );

  tool(
    'save_milestone',
    'Create or change a milestone',
    'A step of a project. Without milestone_id a new one is made in project_id. Put an issue in it with update_issue.',
    {
      milestone_id: existing('milestone'),
      project_id: uuidSchema.optional(),
      ...optional(createMilestoneBodySchema),
      idempotency_key: key,
    },
    WRITE,
    async (args) => {
      const body = bodyOf(args, 'milestone_id', 'project_id', 'idempotency_key');
      const options = { body, idempotencyKey: args.idempotency_key };
      if (args.milestone_id) {
        return send('PATCH', `/api/milestones/${args.milestone_id}`, milestoneSchema, {
          ...options,
          schema: updateMilestoneBodySchema,
        });
      }
      const project = required(args.project_id, 'project_id');
      return send('POST', `/api/projects/${project}/milestones`, milestoneSchema, {
        ...options,
        schema: createMilestoneBodySchema,
      });
    },
  );

  tool(
    'save_project_update',
    'Post or edit a project status update',
    'A status update of a project: health and Markdown text. Without update_id a new one is posted on project_id.',
    {
      update_id: existing('update'),
      project_id: uuidSchema.optional(),
      ...optional(createStatusUpdateBodySchema),
      idempotency_key: key,
    },
    WRITE,
    async (args) => {
      const body = bodyOf(args, 'update_id', 'project_id', 'idempotency_key');
      const options = { body, idempotencyKey: args.idempotency_key };
      if (args.update_id) {
        return send('PATCH', `/api/project-updates/${args.update_id}`, projectUpdateSchema, {
          ...options,
          schema: editStatusUpdateBodySchema,
        });
      }
      const project = required(args.project_id, 'project_id');
      return send('POST', `/api/projects/${project}/updates`, projectUpdateSchema, {
        ...options,
        schema: createStatusUpdateBodySchema,
      });
    },
  );

  tool(
    'save_project_update_comment',
    'Comment on a project update',
    'Add a comment to a project update (update_id), or change your own (comment_id).',
    { comment_id: existing('comment'), update_id: uuidSchema.optional(), body: bodySchema, idempotency_key: key },
    WRITE,
    async (args) => {
      const options = { body: { body: args.body }, idempotencyKey: args.idempotency_key };
      if (args.comment_id) {
        return send('PATCH', `/api/project-update-comments/${args.comment_id}`, projectUpdateCommentSchema, options);
      }
      const update = required(args.update_id, 'update_id');
      return send('POST', `/api/project-updates/${update}/comments`, projectUpdateCommentSchema, options);
    },
  );

  tool(
    'save_initiative',
    'Create or change an initiative',
    'A goal that groups projects. Without initiative_id a new one is made, which needs name.',
    { initiative_id: existing('initiative'), ...optional(createInitiativeBodySchema), idempotency_key: key },
    WRITE,
    async (args) => {
      const body = bodyOf(args, 'initiative_id', 'idempotency_key');
      const options = { body, idempotencyKey: args.idempotency_key };
      if (args.initiative_id) {
        return send('PATCH', `/api/initiatives/${args.initiative_id}`, initiativeSchema, {
          ...options,
          schema: updateInitiativeBodySchema,
        });
      }
      return send('POST', await workspace('/initiatives'), initiativeSchema, {
        ...options,
        schema: createInitiativeBodySchema,
      });
    },
  );

  tool(
    'set_initiative_project',
    'Add a project to an initiative, or take it out',
    'Link a project to an initiative (linked true) or remove the link (linked false).',
    { initiative_id: uuidSchema, project_id: uuidSchema, linked: z.boolean() },
    WRITE_IDEMPOTENT,
    async (args) =>
      send(
        args.linked ? 'PUT' : 'DELETE',
        `/api/initiatives/${args.initiative_id}/projects/${args.project_id}`,
        initiativeDetailSchema,
      ),
  );

  tool(
    'save_initiative_update',
    'Post or edit an initiative status update',
    'Without update_id a new update is posted on initiative_id.',
    {
      update_id: existing('update'),
      initiative_id: uuidSchema.optional(),
      ...optional(createStatusUpdateBodySchema),
      idempotency_key: key,
    },
    WRITE,
    async (args) => {
      const body = bodyOf(args, 'update_id', 'initiative_id', 'idempotency_key');
      const options = { body, idempotencyKey: args.idempotency_key };
      if (args.update_id) {
        return send('PATCH', `/api/initiative-updates/${args.update_id}`, initiativeUpdateSchema, {
          ...options,
          schema: editStatusUpdateBodySchema,
        });
      }
      const initiative = required(args.initiative_id, 'initiative_id');
      return send('POST', `/api/initiatives/${initiative}/updates`, initiativeUpdateSchema, {
        ...options,
        schema: createStatusUpdateBodySchema,
      });
    },
  );

  tool(
    'create_document',
    'Create a document',
    'A Markdown document of the workspace, or of a team (team_id), a project (project_id), or under another document (parent_id).',
    { ...optional(z.object(createDocumentBodySchema.shape)), idempotency_key: key },
    WRITE,
    async (args) =>
      sendDocument('POST', await workspace('/documents'), {
        body: bodyOf(args, 'idempotency_key'),
        schema: createDocumentBodySchema,
        idempotencyKey: args.idempotency_key,
      }),
  );

  tool(
    'update_document',
    'Edit a document',
    'Change a document’s title, icon, color or text. New text is the whole text, with the content_version you read with get_document: if someone changed it since, nothing is overwritten.',
    { document_id: uuidSchema, ...optional(z.object(updateDocumentBodySchema.shape)) },
    WRITE_IDEMPOTENT,
    async (args) =>
      sendDocument('PATCH', `/api/documents/${args.document_id}`, {
        body: bodyOf(args, 'document_id'),
        schema: updateDocumentBodySchema,
      }),
  );

  tool(
    'move_document',
    'Move a document',
    'Put a document under a team, a project or another document. Leave all three out for the workspace.',
    {
      document_id: uuidSchema,
      team_id: uuidSchema.optional(),
      project_id: uuidSchema.optional(),
      parent_id: uuidSchema.optional(),
    },
    WRITE_IDEMPOTENT,
    async (args) =>
      sendDocument('PUT', `/api/documents/${args.document_id}/location`, {
        body: bodyOf(args, 'document_id'),
        schema: moveDocumentBodySchema,
      }),
  );

  tool(
    'restore_document',
    'Restore a deleted document',
    'Bring a document back from the trash (list_trash).',
    { document_id: uuidSchema },
    WRITE_IDEMPOTENT,
    async (args) => sendDocument('POST', `/api/documents/${args.document_id}/restore`),
  );

  tool(
    'save_document_comment',
    'Comment on a document',
    'Add a comment to a document (document_id, parent_id to reply), or change your own (comment_id).',
    {
      comment_id: existing('comment'),
      document_id: uuidSchema.optional(),
      body: bodySchema,
      parent_id: uuidSchema.optional(),
      idempotency_key: key,
    },
    WRITE,
    async (args) => {
      const idempotencyKey = args.idempotency_key;
      if (args.comment_id) {
        return send('PATCH', `/api/document-comments/${args.comment_id}`, documentCommentSchema, {
          body: { body: args.body },
          idempotencyKey,
        });
      }
      const document = required(args.document_id, 'document_id');
      return send('POST', `/api/documents/${document}/comments`, documentCommentSchema, {
        body: bodyOf(args, 'comment_id', 'document_id', 'idempotency_key'),
        schema: createDocumentCommentBodySchema,
        idempotencyKey,
      });
    },
  );

  tool(
    'resolve_document_comment',
    'Resolve or reopen a document comment thread',
    'resolved true closes the thread, false reopens it.',
    { comment_id: uuidSchema, resolved: z.boolean() },
    WRITE_IDEMPOTENT,
    async (args) =>
      send(
        args.resolved ? 'PUT' : 'DELETE',
        `/api/document-comments/${args.comment_id}/resolution`,
        documentCommentSchema,
      ),
  );

  tool(
    'set_reaction',
    'React on a project update or a document',
    'Add (on true) or remove (on false) your emoji. Name one target: project_update_id (with comment_id for one of its comments), document_id or document_comment_id. Issues have add_reaction.',
    {
      project_update_id: uuidSchema.optional(),
      comment_id: uuidSchema.optional().describe('A comment of the project update'),
      document_id: uuidSchema.optional(),
      document_comment_id: uuidSchema.optional(),
      emoji: emojiSchema,
      on: z.boolean(),
    },
    WRITE_IDEMPOTENT,
    async (args) => {
      const targets = [args.project_update_id, args.document_id, args.document_comment_id];
      if (targets.filter((target) => target !== undefined).length !== 1) {
        throw new ThrustqError('Name exactly one of project_update_id, document_id and document_comment_id.');
      }
      const target = args.project_update_id
        ? `project-updates/${args.project_update_id}`
        : args.document_id
          ? `documents/${args.document_id}`
          : `document-comments/${args.document_comment_id}`;
      await ctx.api.send(
        args.on ? 'PUT' : 'DELETE',
        `/api/${target}/reactions/${encodeURIComponent(args.emoji)}`,
        z.unknown(),
        { query: { comment_id: args.project_update_id ? args.comment_id : undefined } },
      );
      return { emoji: args.emoji, on: args.on };
    },
  );

  tool(
    'update_team_settings',
    'Change a team’s workflow settings',
    'Estimate scale, triage, SLA hours per priority, cycles and auto-close or auto-archive. What you leave out stays. Owners and admins.',
    { team_id: uuidSchema, ...optional(z.object(updateTeamSettingsBodySchema.shape)) },
    WRITE_IDEMPOTENT,
    async (args) =>
      send('PATCH', await workspace(`/teams/${args.team_id}/settings`), teamDetailSchema, {
        body: bodyOf(args, 'team_id'),
        schema: updateTeamSettingsBodySchema,
      }),
  );

  tool(
    'save_team_status',
    'Create or change a team status',
    'A status of a team’s workflow. Without status_id a new one is made, which needs name and category. Owners and admins.',
    {
      team_id: uuidSchema,
      status_id: existing('status'),
      ...optional(createTeamStatusBodySchema),
      idempotency_key: key,
    },
    WRITE,
    async (args) => {
      const body = bodyOf(args, 'team_id', 'status_id', 'idempotency_key');
      const options = { body, idempotencyKey: args.idempotency_key };
      const statuses = await workspace(`/teams/${args.team_id}/statuses`);
      if (args.status_id) {
        return send('PATCH', `${statuses}/${args.status_id}`, teamStatusSchema, {
          ...options,
          schema: updateTeamStatusBodySchema,
        });
      }
      return send('POST', statuses, teamStatusRefSchema, { ...options, schema: createTeamStatusBodySchema });
    },
  );

  tool(
    'reorder_team_statuses',
    'Reorder the statuses of a category',
    'ids are every status of the team in this category, in the order wanted.',
    { team_id: uuidSchema, ...reorderTeamStatusesBodySchema.shape },
    WRITE_IDEMPOTENT,
    async (args) =>
      send('PUT', await workspace(`/teams/${args.team_id}/statuses/order`), teamStatusListSchema, {
        body: bodyOf(args, 'team_id'),
        schema: reorderTeamStatusesBodySchema,
      }),
  );

  tool(
    'delete_team_status',
    'Delete a team status',
    'Its issues go to move_to_id, another status of the same category. Owners and admins.',
    { team_id: uuidSchema, status_id: uuidSchema, move_to_id: uuidSchema.optional() },
    DESTRUCTIVE,
    async (args) =>
      send('DELETE', await workspace(`/teams/${args.team_id}/statuses/${args.status_id}`), deletedSchema, {
        query: args.move_to_id ? { move_to_id: args.move_to_id } : undefined,
      }),
  );

  tool(
    'update_cycle',
    'Change a cycle',
    'Name, description or dates of a cycle. starts_on and ends_on go together.',
    { cycle_id: uuidSchema, ...optional(z.object(updateCycleBodySchema.shape)) },
    WRITE_IDEMPOTENT,
    async (args) =>
      send('PATCH', `/api/cycles/${args.cycle_id}`, cycleDetailSchema, {
        body: bodyOf(args, 'cycle_id'),
        schema: updateCycleBodySchema,
      }),
  );

  tool(
    'end_cycle',
    'End the running cycle',
    'Ends a running cycle today: what is not done moves on. It can’t be undone.',
    { cycle_id: uuidSchema },
    DESTRUCTIVE,
    async (args) => send('POST', `/api/cycles/${args.cycle_id}/end`, cycleDetailSchema),
  );

  tool(
    'update_label',
    'Change a label',
    'Name, color, description or group (parent_id, null for none) of a label.',
    { label_id: uuidSchema, ...optional(z.object(updateLabelBodySchema.shape)) },
    WRITE_IDEMPOTENT,
    async (args) =>
      send('PATCH', `/api/labels/${args.label_id}`, labelRowSchema, {
        body: bodyOf(args, 'label_id'),
        schema: updateLabelBodySchema,
      }),
  );

  tool(
    'save_template',
    'Create or change a template or recurring issue',
    'Without template_id a new one is made (name needed; team_id for a team’s). repeat makes it a recurring issue.',
    { template_id: existing('template'), ...optional(createTemplateBodySchema), idempotency_key: key },
    WRITE,
    async (args) => {
      const body = bodyOf(args, 'template_id', 'idempotency_key');
      const options = { body, idempotencyKey: args.idempotency_key };
      if (args.template_id) {
        return send('PATCH', `/api/templates/${args.template_id}`, templateSchema, {
          ...options,
          schema: updateTemplateBodySchema,
        });
      }
      return send('POST', await workspace('/templates'), templateSchema, {
        ...options,
        schema: createTemplateBodySchema,
      });
    },
  );

  tool(
    'save_view',
    'Create or change a saved view',
    'A saved filter. Without view_id a new one is made (name, scope and filters needed). filters is the model list_issues takes as filter.',
    {
      view_id: existing('view'),
      ...optional(createViewBodySchema),
      shared_with_team_id: updateViewBodySchema.shape.shared_with_team_id,
      display: updateViewBodySchema.shape.display,
      idempotency_key: key,
    },
    WRITE,
    async (args) => {
      const body = bodyOf(args, 'view_id', 'idempotency_key');
      const options = { body, idempotencyKey: args.idempotency_key };
      if (args.view_id) {
        return send('PATCH', `/api/views/${args.view_id}`, viewSchema, { ...options, schema: updateViewBodySchema });
      }
      // Sharing and display options are set on a view that exists: a second request, when they are asked for.
      const { shared_with_team_id, display, ...made } = body;
      const after = bodyOf({ shared_with_team_id, display });
      const changes = Object.keys(after).length > 0 ? checked(updateViewBodySchema, after) : undefined;
      const view = await send('POST', await workspace('/views'), viewSchema, {
        ...options,
        body: made,
        schema: createViewBodySchema,
      });
      if (!changes) return view;
      return afterwards('view', view.id, () => send('PATCH', `/api/views/${view.id}`, viewSchema, { body: changes }));
    },
  );

  tool(
    'save_dashboard',
    'Create or change a dashboard',
    'A dashboard of Insights. Without dashboard_id a new one is made (name needed). A chart is the query string of the Insights page address; change them with add_chart and remove_chart.',
    {
      dashboard_id: existing('dashboard'),
      ...optional(createDashboardBodySchema),
      add_chart: updateDashboardBodySchema.shape.add_chart,
      remove_chart: updateDashboardBodySchema.shape.remove_chart,
      shared_with_team_id: updateDashboardBodySchema.shape.shared_with_team_id,
      idempotency_key: key,
    },
    WRITE,
    async (args) => {
      const body = bodyOf(args, 'dashboard_id', 'idempotency_key');
      const options = { body, idempotencyKey: args.idempotency_key };
      if (args.dashboard_id) {
        return send('PATCH', `/api/dashboards/${args.dashboard_id}`, dashboardSchema, {
          ...options,
          schema: updateDashboardBodySchema,
        });
      }
      // Sharing is set on a dashboard that exists: a second request, when it is asked for.
      const { shared_with_team_id, add_chart, remove_chart, ...made } = body;
      if (add_chart !== undefined || remove_chart !== undefined) {
        throw new ThrustqError('A new dashboard takes charts, not add_chart or remove_chart.');
      }
      const board = await send('POST', await workspace('/dashboards'), dashboardSchema, {
        ...options,
        body: made,
        schema: createDashboardBodySchema,
      });
      if (shared_with_team_id === undefined) return board;
      return afterwards('dashboard', board.id, () =>
        send('PATCH', `/api/dashboards/${board.id}`, dashboardSchema, { body: { shared_with_team_id } }),
      );
    },
  );

  const describe = async (issue: z.infer<typeof issueSchema>) => describeIssue(issue, await ctx.links());

  tool(
    'delete_issue',
    'Delete an issue',
    'Move an issue to the trash. restore_issue brings it back for 30 days.',
    { issue: issueRef },
    DESTRUCTIVE,
    async (args) => {
      const route = await ctx.issueRoute(args.issue);
      return ctx.api.send('DELETE', route.path, deletedSchema, { query: route.query });
    },
  );

  tool(
    'restore_issue',
    'Restore a deleted issue',
    'Bring an issue back from the trash (list_trash).',
    { issue: issueRef },
    WRITE_IDEMPOTENT,
    async (args) => {
      const route = await ctx.issueRoute(args.issue, '/restore');
      return describe(await ctx.api.send('POST', route.path, issueSchema, { query: route.query }));
    },
  );

  tool(
    'set_issue_archived',
    'Archive or unarchive an issue',
    'archived true puts an issue away, so lists leave it out; false brings it back.',
    { issue: issueRef, archived: z.boolean() },
    WRITE_IDEMPOTENT,
    async (args) => {
      const route = await ctx.issueRoute(args.issue, '/archive');
      const method = args.archived ? 'PUT' : 'DELETE';
      return describe(await ctx.api.send(method, route.path, issueSchema, { query: route.query }));
    },
  );

  tool(
    'duplicate_issue',
    'Copy an issue',
    'Make a copy of an issue, with its sub-issues when with_sub_issues is true. To say two issues are the same, use mark_duplicate.',
    { issue: issueRef, with_sub_issues: z.boolean().optional(), idempotency_key: key },
    WRITE,
    async (args) => {
      const route = await ctx.issueRoute(args.issue, '/duplicate');
      return describe(
        await ctx.api.send('POST', route.path, issueSchema, {
          query: route.query,
          body: bodyOf(args, 'issue', 'idempotency_key'),
          idempotencyKey: args.idempotency_key,
        }),
      );
    },
  );

  tool(
    'mark_duplicate',
    'Mark an issue as a duplicate',
    'Say that issue repeats duplicate_of: it gets the relation and the Duplicate status.',
    { issue: issueRef, duplicate_of: issueRef },
    WRITE_IDEMPOTENT,
    async (args) => {
      const route = await ctx.issueRoute(args.issue, '/duplicate-of');
      return describe(
        await ctx.api.send('PUT', route.path, issueSchema, {
          query: route.query,
          body: { issue: args.duplicate_of },
        }),
      );
    },
  );

  tool(
    'edit_comment',
    'Edit your comment on an issue',
    'Replace the text of one of your own comments (list_comments).',
    { issue: issueRef, comment_id: uuidSchema, body: bodySchema },
    WRITE_IDEMPOTENT,
    async (args) => {
      const route = await ctx.issueRoute(args.issue, `/comments/${args.comment_id}`);
      const comment = await ctx.api.send('PATCH', route.path, commentSchema, {
        query: route.query,
        body: { body: args.body },
      });
      return describeComment(comment);
    },
  );

  tool(
    'set_reminder',
    'Set or clear your reminder on an issue',
    'Thrustq notifies you about the issue at remind_at (ISO 8601 with offset). null clears it.',
    { issue: issueRef, remind_at: timestampSchema.nullable() },
    WRITE_IDEMPOTENT,
    async (args) => {
      const route = await ctx.issueRoute(args.issue, '/reminder');
      const options = { query: route.query };
      return args.remind_at === null
        ? ctx.api.send('DELETE', route.path, reminderSchema, options)
        : ctx.api.send('PUT', route.path, reminderSchema, { ...options, body: { remind_at: args.remind_at } });
    },
  );

  tool(
    'set_subscription',
    'Follow or unfollow an issue',
    'subscribed true sends you its notifications, false stops them.',
    { issue: issueRef, subscribed: z.boolean() },
    WRITE_IDEMPOTENT,
    async (args) => {
      const route = await ctx.issueRoute(args.issue, '/subscription');
      const method = args.subscribed ? 'PUT' : 'DELETE';
      return ctx.api.send(method, route.path, subscriptionSchema, { query: route.query });
    },
  );

  tool(
    'upload_attachment',
    'Attach a file',
    'Attach a file to an issue or a document: give its text, or content_base64 for other bytes. Answers a Markdown link to put in the description or a comment.',
    {
      issue: issueRef.optional(),
      document_id: uuidSchema.optional(),
      name: z.string().min(1).max(200),
      text: z.string().optional(),
      content_base64: z.base64().optional(),
    },
    WRITE,
    async (args) => {
      if ((args.text === undefined) === (args.content_base64 === undefined)) {
        throw new ThrustqError('Give either text or content_base64.');
      }
      const data = args.text !== undefined ? Buffer.from(args.text) : Buffer.from(args.content_base64 ?? '', 'base64');
      if (data.length === 0 || data.length > ATTACHMENT_MAX_BYTES) {
        throw new ThrustqError(`A file is 1 byte to ${ATTACHMENT_MAX_BYTES} bytes.`);
      }
      const route = await attachmentsRoute(ctx, args);
      let path = route.path;
      // The upload route takes the issue's id, not its key.
      if (args.issue) {
        const issue = await ctx.issueRoute(args.issue);
        const found = await ctx.api.get(issue.path, issueSchema, issue.query);
        path = `/api/issues/${found.id}/attachments`;
      }
      const file = await ctx.api.upload(path, attachmentSchema, data, args.name);
      return { ...file, markdown: attachmentMarkdown(file) };
    },
  );

  tool(
    'snooze_notification',
    'Snooze a notification',
    'Hide a notification until a time (ISO 8601 with offset). null brings it back.',
    { notification_id: uuidSchema, until: timestampSchema.nullable() },
    WRITE_IDEMPOTENT,
    async (args) =>
      send('PUT', `/api/notifications/${args.notification_id}/snooze`, doneSchema, { body: { until: args.until } }),
  );

  tool(
    'set_notification_archived',
    'Archive a notification',
    'Put a notification of your Inbox in the archive (it is marked read), or take it back with archived: false.',
    { notification_id: uuidSchema, archived: z.boolean() },
    WRITE_IDEMPOTENT,
    async (args) =>
      send('PUT', `/api/notifications/${args.notification_id}/archived`, doneSchema, {
        body: { archived: args.archived },
      }),
  );

  const DELETABLE = {
    milestone: (id: string) => `/api/milestones/${id}`,
    project_update: (id: string) => `/api/project-updates/${id}`,
    project_update_comment: (id: string) => `/api/project-update-comments/${id}`,
    initiative: (id: string) => `/api/initiatives/${id}`,
    initiative_update: (id: string) => `/api/initiative-updates/${id}`,
    document: (id: string) => `/api/documents/${id}`,
    document_comment: (id: string) => `/api/document-comments/${id}`,
    template: (id: string) => `/api/templates/${id}`,
    view: (id: string) => `/api/views/${id}`,
    dashboard: (id: string) => `/api/dashboards/${id}`,
    notification: (id: string) => `/api/notifications/${id}`,
    label: (id: string) => `/api/labels/${id}`,
  } as const;

  tool(
    'delete_item',
    'Delete something',
    'Delete a milestone, update, comment, initiative, document, template, saved view, dashboard, attachment, notification or label. A document goes to the trash; the rest is gone for good. A label comes off every issue (owners and admins only; merge_labels keeps them labelled). An issue_comment also needs issue. Issues have delete_issue.',
    {
      kind: z.enum([...(Object.keys(DELETABLE) as (keyof typeof DELETABLE)[]), 'attachment', 'issue_comment']),
      id: uuidSchema,
      issue: issueRef.optional(),
    },
    DESTRUCTIVE,
    async (args) => {
      if (args.kind === 'issue_comment') {
        if (!args.issue) throw new ThrustqError('An issue_comment also needs issue.');
        const route = await ctx.issueRoute(args.issue, `/comments/${args.id}`);
        return ctx.api.send('DELETE', route.path, deletedSchema, { query: route.query });
      }
      if (args.kind === 'attachment') {
        await ctx.api.send('DELETE', `/api/attachments/${args.id}`, attachmentSchema);
        return { id: args.id, deleted: true };
      }
      // One key for the request and its retries inside the client: a delete is the same however often it is sent.
      return ctx.api.send('DELETE', DELETABLE[args.kind](args.id), deletedSchema, { idempotencyKey: randomUUID() });
    },
  );
}
