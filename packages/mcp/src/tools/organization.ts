import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import {
  createProjectBodySchema,
  createTeamBodySchema,
  doneSchema,
  IDEMPOTENCY_KEY_MAX_LENGTH,
  issueSchema,
  labelRowSchema,
  projectDetailSchema,
  projectMemberPageSchema,
  projectMemberSchema,
  syncNameSchema,
  teamDetailSchema,
  teamMemberPageSchema,
  teamMemberSchema,
  uuidSchema,
} from '@thrustq/shared';
import { z } from 'zod';
import { ThrustqError } from '../api.js';
import type { Context } from '../context.js';
import { clipped, describeIssue } from '../shape.js';
import { DESTRUCTIVE, defineTool, type ToolSetup, WRITE, WRITE_IDEMPOTENT } from './helpers.js';
import { issueRef } from './resources.js';
import { checked } from './write.js';

// Projects, teams and who is in them, moving an issue and merging labels. Each is one call of the API, which runs the
// mutation the web app runs, so the person's role decides what works.

const key = z
  .string()
  .min(1)
  .max(IDEMPOTENCY_KEY_MAX_LENGTH)
  .regex(/^[\x21-\x7e]+$/, 'Printable characters without spaces')
  .optional()
  .describe('Send the same key again to retry this call safely: nothing is done twice. A new key for a new call');

/** Which list of members: a team's or a private project's. */
const group = { team_id: uuidSchema.optional(), project_id: uuidSchema.optional() };
const person = z.union([uuidSchema, z.literal('me')]).describe('A user_id from list_members, or "me"');

type Group = { team_id?: string | undefined; project_id?: string | undefined };

/** The route of the member list of the one team or project named. */
export async function membersRoute(ctx: Context, { team_id, project_id }: Group): Promise<string> {
  if (team_id !== undefined && project_id === undefined) {
    return `/api/workspaces/${(await ctx.me()).workspaceId}/teams/${team_id}/members`;
  }
  if (project_id !== undefined && team_id === undefined) return `/api/projects/${project_id}/members`;
  throw new ThrustqError('Give one of team_id and project_id.');
}

/** The user_ids of everyone on the list, all its pages. */
export async function memberIds(ctx: Context, of: Group): Promise<Set<string>> {
  const path = await membersRoute(ctx, of);
  // What both kinds of list have in common.
  const schema: z.ZodType<{ items: { user_id: string }[]; next_cursor: string | null }> =
    of.team_id === undefined ? projectMemberPageSchema : teamMemberPageSchema;
  const ids = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await ctx.api.get(path, schema, { limit: 100, cursor });
    for (const member of page.items) ids.add(member.user_id);
    cursor = page.next_cursor ?? undefined;
  } while (cursor !== undefined);
  return ids;
}

export function registerOrganizationWriteTools(server: McpServer, ctx: Context, setup: ToolSetup): void {
  const workspace = async (suffix: string) => `/api/workspaces/${(await ctx.me()).workspaceId}${suffix}`;
  const tool = <Shape extends z.ZodRawShape>(
    name: string,
    title: string,
    description: string,
    inputSchema: Shape,
    annotations: ToolAnnotations,
    handler: (args: z.infer<z.ZodObject<Shape>>) => Promise<unknown>,
  ) => defineTool(server, setup, name, { title, description, inputSchema, annotations }, handler);

  tool(
    'create_project',
    'Create a project',
    'A new project of a team (list_teams). prefix is 2 to 5 capital letters, unique in the workspace, and never changes: it starts the issue keys (WEB-42). access public (the default) is everyone who sees the team; private is member_ids, members of that team. Owners and admins only.',
    { ...createProjectBodySchema.shape, idempotency_key: key },
    WRITE,
    async ({ idempotency_key, ...body }) =>
      clipped(
        await ctx.api.send('POST', await workspace('/projects'), projectDetailSchema, {
          body: checked(createProjectBodySchema, body),
          idempotencyKey: idempotency_key,
        }),
      ),
  );

  tool(
    'set_project_archived',
    'Archive or unarchive a project',
    'archived true retires a project: it leaves the navigation and nothing in it can be changed until archived is false again. A team’s Triage project can’t be archived. Owners and admins only.',
    { project_id: uuidSchema, archived: z.boolean() },
    WRITE_IDEMPOTENT,
    async ({ project_id, archived }) =>
      clipped(
        await ctx.api.send(archived ? 'PUT' : 'DELETE', `/api/projects/${project_id}/archive`, projectDetailSchema),
      ),
  );

  tool(
    'create_team',
    'Create a team',
    'A new team, with a Triage project whose issue keys start with prefix (2 to 5 capital letters, unique in the workspace). access private (the default) is its members and the owners; public is everyone but guests. parent_id makes it a sub-team. A team can’t be deleted or archived. Owners and admins only.',
    { ...createTeamBodySchema.shape, idempotency_key: key },
    WRITE,
    async ({ idempotency_key, ...body }) =>
      ctx.api.send('POST', await workspace('/teams'), teamDetailSchema, {
        body: checked(createTeamBodySchema, body),
        idempotencyKey: idempotency_key,
      }),
  );

  tool(
    'rename_team',
    'Rename a team',
    'Change a team’s name. Owners and admins only.',
    { team_id: uuidSchema, name: syncNameSchema },
    WRITE_IDEMPOTENT,
    async ({ team_id, name }) =>
      ctx.api.send('PATCH', await workspace(`/teams/${team_id}`), teamDetailSchema, { body: { name } }),
  );

  tool(
    'add_member',
    'Add a person to a team or project',
    'Give a person of the workspace a team (team_id) or a private project (project_id, they must be in its team). They then see what is in it, so do this only when the person you work for asks. It invites nobody to the workspace. Owners and admins only.',
    { ...group, user_id: person },
    WRITE_IDEMPOTENT,
    async ({ user_id, ...of }) => {
      const id = user_id === 'me' ? (await ctx.me()).userId : user_id;
      const schema: z.ZodType<{ user_id: string }> = of.team_id === undefined ? projectMemberSchema : teamMemberSchema;
      await ctx.api.send('PUT', `${await membersRoute(ctx, of)}/${id}`, schema);
      return { ...of, user_id: id, member: true };
    },
  );

  tool(
    'remove_member',
    'Take a person out of a team or project',
    'From a team (team_id, also its sub-teams and private projects) or a private project (project_id). Their issues they can no longer see are unassigned, which adding them back does not undo. Owners and admins only.',
    { ...group, user_id: person },
    DESTRUCTIVE,
    async ({ user_id, ...of }) => {
      const id = user_id === 'me' ? (await ctx.me()).userId : user_id;
      await ctx.api.send('DELETE', `${await membersRoute(ctx, of)}/${id}`, doneSchema);
      return { ...of, user_id: id, member: false };
    },
  );

  tool(
    'move_issue',
    'Move an issue to another project',
    'The issue gets a new key in that project (the old one still finds it). It loses its parent, its sub-issues (they stay behind), its milestone, a cycle of another team and an assignee who can’t see the project; moving it back restores none of these.',
    { issue: issueRef, project_id: uuidSchema },
    DESTRUCTIVE,
    async ({ issue, project_id }) => {
      const route = await ctx.issueRoute(issue, '/move');
      const moved = await ctx.api.send('POST', route.path, issueSchema, { query: route.query, body: { project_id } });
      return describeIssue(moved, await ctx.links());
    },
  );

  tool(
    'merge_labels',
    'Merge one label into another',
    'Every issue with label_id gets into_label_id instead, and label_id is deleted for good. To only delete a label use delete_item. Owners and admins only.',
    { label_id: uuidSchema, into_label_id: uuidSchema },
    DESTRUCTIVE,
    async ({ label_id, into_label_id }) =>
      ctx.api.send('POST', `/api/labels/${label_id}/merge`, labelRowSchema, { body: { into_label_id } }),
  );
}
