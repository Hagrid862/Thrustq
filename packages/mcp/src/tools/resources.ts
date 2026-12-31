import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  attachmentListSchema,
  cycleDetailSchema,
  cycleProgressSchema,
  dashboardPageSchema,
  documentCommentPageSchema,
  documentPageSchema,
  documentSchema,
  documentTrashSchema,
  documentVersionContentSchema,
  documentVersionsSchema,
  gitLinkListSchema,
  initiativeDetailSchema,
  initiativePageSchema,
  initiativeUpdatePageSchema,
  issueRefSchema,
  milestonePageSchema,
  projectDetailSchema,
  projectUpdateCommentPageSchema,
  projectUpdatePageSchema,
  projectUpdateReactionPageSchema,
  teamDetailSchema,
  templatePageSchema,
  trashPageSchema,
  uuidSchema,
  viewPageSchema,
} from '@thrustq/shared';
import { z } from 'zod';
import { ThrustqError } from '../api.js';
import type { Context } from '../context.js';
import { dataResult } from '../result.js';
import { clipped, TEXT_MAX, textPart } from '../shape.js';
import { asResult, defineTool, READ_ONLY, type ToolSetup } from './helpers.js';

// The read tools for everything around issues (#713): projects and their updates, initiatives, documents, team
// settings, templates, saved views, dashboards, the trash and files. Each is one or two `GET`s of the issue API.

export const issueRef = issueRefSchema.describe('The issue key such as WEB-42, or its id');
const limit = z.int().min(1).max(50).optional().describe('How many to return, 1 to 50 (default 20)');
const cursor = z.string().min(1).max(512).optional().describe('next_cursor of the previous answer');
const offset = z.int().nonnegative().optional().describe('next_offset of the previous answer, for a long text');
const DEFAULT_PAGE = 20;

const paging = (args: { limit?: number; cursor?: string }) => ({
  limit: String(args.limit ?? DEFAULT_PAGE),
  cursor: args.cursor,
});

/** A row with a long text: the part from `from`, and where the next one starts. */
function withTextPart<T extends object>(row: T, field: keyof T & string, from: number) {
  const text = String(row[field] ?? '');
  const part = textPart(text, from);
  return {
    ...clipped({ ...row, [field]: '' }),
    [field]: part.text,
    ...(from > 0 || part.next_offset !== null ? { [`${field}_next_offset`]: part.next_offset } : {}),
  };
}

/** The route of the file a tool names: of an issue or of a document, exactly one of the two. */
export async function attachmentsRoute(ctx: Context, args: { issue?: string; document_id?: string }) {
  if ((args.issue === undefined) === (args.document_id === undefined)) {
    throw new ThrustqError('Give either issue or document_id.');
  }
  if (args.document_id) return { path: `/api/documents/${args.document_id}/attachments`, query: undefined };
  return ctx.issueRoute(args.issue as string, '/attachments');
}

/** The bytes as text, or null when they are not UTF-8 text. */
function asText(data: Uint8Array): string | null {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
    return text.includes('\u0000') ? null : text;
  } catch {
    return null;
  }
}

/** The largest image handed to the model as an image. */
const IMAGE_MAX_BYTES = 4 * 1024 * 1024;

export function registerResourceReadTools(server: McpServer, ctx: Context, setup: ToolSetup): void {
  const workspace = async (suffix: string) => `/api/workspaces/${(await ctx.me()).workspaceId}${suffix}`;
  const tool = <Shape extends z.ZodRawShape>(
    name: string,
    title: string,
    description: string,
    inputSchema: Shape,
    handler: (args: z.infer<z.ZodObject<Shape>>) => Promise<unknown>,
  ) => defineTool(server, setup, name, { title, description, inputSchema, annotations: READ_ONLY }, handler);

  tool(
    'get_project',
    'Read a project’s overview',
    'A project’s description, status, priority, lead, dates and milestones. A long description comes in parts: join them all before you write.',
    { project_id: uuidSchema.describe('From list_projects'), description_offset: offset },
    async (args) => {
      const project = await ctx.api.get(`/api/projects/${args.project_id}`, projectDetailSchema);
      const milestones = await ctx.api.get(`/api/projects/${args.project_id}/milestones`, milestonePageSchema, {
        limit: '100',
      });
      return {
        ...withTextPart(project, 'description', args.description_offset ?? 0),
        milestones: clipped(milestones.items),
      };
    },
  );

  tool(
    'list_project_updates',
    'List a project’s status updates',
    'The status updates posted on a project, the newest first: health (on_track, at_risk, off_track) and text.',
    { project_id: uuidSchema, limit, cursor },
    async (args) =>
      clipped(await ctx.api.get(`/api/projects/${args.project_id}/updates`, projectUpdatePageSchema, paging(args))),
  );

  tool(
    'list_project_update_comments',
    'List the comments on a project update',
    'The comments on one project update, and the reactions on it and on them.',
    { update_id: uuidSchema, limit, cursor },
    async (args) => {
      const route = `/api/project-updates/${args.update_id}`;
      const comments = await ctx.api.get(`${route}/comments`, projectUpdateCommentPageSchema, paging(args));
      const reactions = await ctx.api.get(`${route}/reactions`, projectUpdateReactionPageSchema, { limit: '100' });
      return { ...clipped(comments), reactions: clipped(reactions.items) };
    },
  );

  tool(
    'list_initiatives',
    'List initiatives',
    'The initiatives of the workspace: goals that group projects.',
    { limit, cursor },
    async (args) => clipped(await ctx.api.get(await workspace('/initiatives'), initiativePageSchema, paging(args))),
  );

  tool(
    'get_initiative',
    'Read an initiative',
    'One initiative with the ids of its projects (the ones you can see) and its status updates. A long description comes in parts: join them all before you write.',
    { initiative_id: uuidSchema, description_offset: offset },
    async (args) => {
      const route = `/api/initiatives/${args.initiative_id}`;
      const initiative = await ctx.api.get(route, initiativeDetailSchema);
      const updates = await ctx.api.get(`${route}/updates`, initiativeUpdatePageSchema, { limit: '20' });
      return {
        ...withTextPart(initiative, 'description', args.description_offset ?? 0),
        updates: clipped(updates.items),
      };
    },
  );

  tool(
    'list_documents',
    'List documents',
    'Documents without their text: all you can see, or those of a team, a project or right under another document.',
    {
      team_id: uuidSchema.optional(),
      project_id: uuidSchema.optional(),
      parent_id: uuidSchema.optional(),
      limit,
      cursor,
    },
    async (args) =>
      clipped(
        await ctx.api.get(await workspace('/documents'), documentPageSchema, {
          ...paging(args),
          team_id: args.team_id,
          project_id: args.project_id,
          parent_id: args.parent_id,
        }),
      ),
  );

  tool(
    'get_document',
    'Read a document',
    'A document’s title and Markdown text. content_version is what update_document writes against. A long text comes in parts: pass content_next_offset as content_offset and join them all before you write. version_id (list_document_versions) reads an older version.',
    { document_id: uuidSchema, version_id: uuidSchema.optional(), content_offset: offset },
    async (args) => {
      const from = args.content_offset ?? 0;
      if (args.version_id) {
        const version = await ctx.api.get(
          `/api/documents/${args.document_id}/versions/${args.version_id}`,
          documentVersionContentSchema,
        );
        return withTextPart(version, 'content', from);
      }
      const document = await ctx.api.get(`/api/documents/${args.document_id}`, documentSchema);
      const shaped = withTextPart(document, 'content', from);
      // Only the last part carries the version, so a part is never written back as the whole text.
      return 'content_next_offset' in shaped && shaped.content_next_offset !== null
        ? { ...shaped, content_version: undefined }
        : shaped;
    },
  );

  tool(
    'list_document_versions',
    'List a document’s versions',
    'The history of a document, the newest first. Read one with get_document and version_id.',
    { document_id: uuidSchema },
    async (args) => ctx.api.get(`/api/documents/${args.document_id}/versions`, documentVersionsSchema),
  );

  tool(
    'list_document_comments',
    'List the comments on a document',
    'The comments on a document, the oldest first; a reply has parent_id.',
    { document_id: uuidSchema, limit, cursor },
    async (args) =>
      clipped(
        await ctx.api.get(`/api/documents/${args.document_id}/comments`, documentCommentPageSchema, paging(args)),
      ),
  );

  tool(
    'get_team',
    'Read a team’s settings',
    'A team’s workflow settings: estimate scale, triage, SLA hours, cycles, auto-close and auto-archive.',
    { team_id: uuidSchema.describe('From list_teams') },
    async (args) => clipped(await ctx.api.get(await workspace(`/teams/${args.team_id}`), teamDetailSchema)),
  );

  tool(
    'get_cycle',
    'Read a cycle',
    'One cycle with its description, which list_cycles leaves out. A long text comes in parts: pass description_next_offset as description_offset and join them all before you write.',
    { cycle_id: uuidSchema.describe('From list_cycles'), description_offset: offset },
    async (args) =>
      withTextPart(
        await ctx.api.get(`/api/cycles/${args.cycle_id}`, cycleDetailSchema),
        'description',
        args.description_offset ?? 0,
      ),
  );

  tool(
    'get_cycle_progress',
    'Read a cycle’s progress',
    'How far a cycle is: scope, started and completed issues (points too, for a team that estimates), the burn-up day by day, and the split by assignee, label, priority and project. Only issues you can see are counted. A finished cycle reads as it ended, so what rolled over counts as not completed.',
    { cycle_id: uuidSchema.describe('From list_cycles') },
    async (args) => ctx.api.get(`/api/cycles/${args.cycle_id}/progress`, cycleProgressSchema),
  );

  tool(
    'list_templates',
    'List issue templates and recurring issues',
    'Issue templates. One with repeat makes an issue on that schedule.',
    { team_id: uuidSchema.optional(), limit, cursor },
    async (args) =>
      clipped(
        await ctx.api.get(await workspace('/templates'), templatePageSchema, {
          ...paging(args),
          team_id: args.team_id,
        }),
      ),
  );

  tool(
    'list_views',
    'List saved views',
    'Your saved views and the ones shared with your teams, with their filters. list_issues takes view_id.',
    { limit, cursor },
    async (args) => clipped(await ctx.api.get(await workspace('/views'), viewPageSchema, paging(args))),
  );

  tool(
    'list_dashboards',
    'List dashboards',
    'Your dashboards of Insights and the ones shared with your teams, with their charts.',
    { limit, cursor },
    async (args) => clipped(await ctx.api.get(await workspace('/dashboards'), dashboardPageSchema, paging(args))),
  );

  tool(
    'list_trash',
    'List what is in the trash',
    'Deleted issues or documents that can still be restored.',
    { kind: z.enum(['issues', 'documents']), limit, cursor },
    async (args) =>
      args.kind === 'issues'
        ? ctx.api.get(await workspace('/trash'), trashPageSchema, paging(args))
        : ctx.api.get(await workspace('/documents/trash'), documentTrashSchema),
  );

  tool(
    'list_attachments',
    'List the files of an issue or a document',
    'The files attached to an issue or to a document. Read one with get_attachment.',
    { issue: issueRef.optional(), document_id: uuidSchema.optional() },
    async (args) => {
      const route = await attachmentsRoute(ctx, args);
      return ctx.api.get(route.path, attachmentListSchema, route.query);
    },
  );

  tool(
    'get_attachment',
    'Read an attached file',
    'An image comes back as an image; a text file as its text (in parts: pass next_offset as offset). Other files can’t be read here.',
    { attachment_id: uuidSchema.describe('From list_attachments, or from a /api/attachments/{id} link'), offset },
    async (args) => {
      const file = await ctx.api.download(`/api/attachments/${args.attachment_id}`);
      const about = { id: args.attachment_id, content_type: file.contentType, size: file.data.length };
      if (file.contentType.startsWith('image/') && file.data.length <= IMAGE_MAX_BYTES) {
        const result = dataResult(about);
        result.content.push({
          type: 'image',
          data: Buffer.from(file.data).toString('base64'),
          mimeType: file.contentType,
        });
        return asResult(result);
      }
      const text = asText(file.data);
      if (text === null) return { ...about, note: 'Not text and not an image this server can show.' };
      const part = textPart(text, args.offset ?? 0);
      return { ...about, text: part.text, next_offset: part.next_offset, part_size: TEXT_MAX };
    },
  );

  tool(
    'list_git_links',
    'List the pull requests and commits of an issue',
    'The pull requests and commits linked to an issue.',
    { issue: issueRef },
    async (args) => {
      const route = await ctx.issueRoute(args.issue, '/git-links');
      return clipped(await ctx.api.get(route.path, gitLinkListSchema, route.query));
    },
  );
}
