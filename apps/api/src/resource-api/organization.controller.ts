import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import {
  type CreateProjectBody,
  type CreateTeamBody,
  createProjectBodySchema,
  createTeamBodySchema,
  type Done,
  doneSchema,
  type ProjectDetail,
  type ProjectMemberPage,
  type ProjectMemberParams,
  type ProjectMemberRow,
  type ProjectParams,
  projectDetailSchema,
  projectMemberPageSchema,
  projectMemberParamsSchema,
  projectMemberSchema,
  projectParamsSchema,
  type RenameTeamBody,
  type ResourcePageQuery,
  renameTeamBodySchema,
  resourcePageQuerySchema,
  type TeamDetail,
  type TeamInWorkspaceParams,
  type TeamMemberInWorkspaceParams,
  type TeamMemberPage,
  type TeamMemberRow,
  teamDetailSchema,
  teamInWorkspaceParamsSchema,
  teamMemberInWorkspaceParamsSchema,
  teamMemberPageSchema,
  teamMemberSchema,
  type WorkspaceParams,
  workspaceParamsSchema,
} from '@thrustq/shared';
import { and, eq, type SQL } from 'drizzle-orm';
import type { Response } from 'express';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { projectMember, teamMember } from '../database/schema.js';
import { fingerprint } from '../issue-api/idempotency.js';
import { keyOf } from '../issue-api/issue-api.controller.js';
import { ResourceController, TokenRead, TokenWrite } from './decorators.js';
import { ResourceRows } from './resource-rows.service.js';
import { ResourceWrites } from './resource-writes.service.js';

/** The one row a write left behind; 404 when someone took it away meanwhile. */
function only<Row>([row]: readonly Row[]): Row {
  if (!row) throw new NotFoundException();
  return row;
}

/**
 * Projects, teams and who is in them. Every write is the mutation the web app sends, so owners and admins do what they
 * may do there and nobody else does (docs/architecture/permissions.md). A team or project is never deleted, and only a
 * project can be archived. Who sees one (`set_access`) is changed in the web app.
 */
@Controller()
@ResourceController()
export class OrganizationController {
  constructor(
    private readonly rows: ResourceRows,
    private readonly writes: ResourceWrites,
  ) {}

  /** A new project of a team (`project.create`). */
  @Post('workspaces/:workspaceId/projects')
  @TokenWrite()
  @ApiCreatedResponse({ standardSchema: projectDetailSchema })
  async createProject(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) { workspaceId }: WorkspaceParams,
    @Body({ schema: createProjectBodySchema }) body: CreateProjectBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ProjectDetail> {
    const write = { user, workspaceId, key: keyOf(header), response };
    const { access = 'public', member_ids, ...fields } = body;
    const args = { ...fields, access, ...(member_ids && { member_ids: [...member_ids].sort() }) };
    const made = await this.writes.create(write, 'project.create', args);
    return this.rows.one(user, workspaceId, 'project', made);
  }

  /** The project takes no more changes and leaves the navigation; it and its issues stay readable. */
  @Put('projects/:projectId/archive')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: projectDetailSchema })
  archive(
    @SignedIn() user: RequestUser,
    @Param({ schema: projectParamsSchema }) { projectId }: ProjectParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ProjectDetail> {
    return this.shelve(user, projectId, keyOf(header), response, 'project.archive');
  }

  @Delete('projects/:projectId/archive')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: projectDetailSchema })
  unarchive(
    @SignedIn() user: RequestUser,
    @Param({ schema: projectParamsSchema }) { projectId }: ProjectParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ProjectDetail> {
    return this.shelve(user, projectId, keyOf(header), response, 'project.unarchive');
  }

  /** The member list of a private project. A public one has none: everyone who sees its team sees it. */
  @Get('projects/:projectId/members')
  @TokenRead()
  @ApiOkResponse({ standardSchema: projectMemberPageSchema })
  async projectMembers(
    @SignedIn() user: RequestUser,
    @Param({ schema: projectParamsSchema }) { projectId }: ProjectParams,
    @Query({ schema: resourcePageQuerySchema }) query: ResourcePageQuery,
  ): Promise<ProjectMemberPage> {
    const id = projectId.toLowerCase();
    const workspaceId = await this.rows.locate(user, 'project', id);
    return this.rows.page(user, workspaceId, 'project_member', { ...query, where: eq(projectMember.projectId, id) });
  }

  @Put('projects/:projectId/members/:userId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: projectMemberSchema })
  async addProjectMember(
    @SignedIn() user: RequestUser,
    @Param({ schema: projectMemberParamsSchema }) params: ProjectMemberParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ProjectMemberRow> {
    const id = params.projectId.toLowerCase();
    const userId = params.userId.toLowerCase();
    const workspaceId = await this.rows.locate(user, 'project', id);
    const write = { user, workspaceId, key: keyOf(header), response };
    await this.writes.change(write, 'project_member.add', { project_id: id, user_id: userId });
    const added = and(eq(projectMember.projectId, id), eq(projectMember.userId, userId)) as SQL;
    return only(await this.rows.all(user, workspaceId, 'project_member', added));
  }

  /** Takes the person out: their issues there are unassigned. Removing someone who is not a member changes nothing. */
  @Delete('projects/:projectId/members/:userId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: doneSchema })
  async removeProjectMember(
    @SignedIn() user: RequestUser,
    @Param({ schema: projectMemberParamsSchema }) params: ProjectMemberParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Done> {
    const id = params.projectId.toLowerCase();
    const userId = params.userId.toLowerCase();
    const write = { user, key: keyOf(header), response };
    const find = () => this.rows.locate(user, 'project', id);
    await this.writes.undo(write, find, id, 'project_member.remove', { project_id: id, user_id: userId });
    return { id: userId };
  }

  /** A new team with its Triage project (`team.create`). */
  @Post('workspaces/:workspaceId/teams')
  @TokenWrite()
  @ApiCreatedResponse({ standardSchema: teamDetailSchema })
  async createTeam(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) { workspaceId }: WorkspaceParams,
    @Body({ schema: createTeamBodySchema }) body: CreateTeamBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<TeamDetail> {
    const write = { user, workspaceId, key: keyOf(header), response };
    const { prefix, member_ids = [], ...fields } = body;
    const args = { ...fields, member_ids: [...member_ids].sort() };
    let made = '';
    await this.writes.run(write, fingerprint(['team.create', workspaceId], { ...args, prefix }), (ids) => {
      made = ids.row('resource');
      const default_project = { id: ids.row('default_project'), prefix };
      return [{ name: 'team.create', args: { id: made, default_project, ...args } }];
    });
    return this.rows.one(user, workspaceId, 'team', made);
  }

  @Patch('workspaces/:workspaceId/teams/:teamId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: teamDetailSchema })
  async renameTeam(
    @SignedIn() user: RequestUser,
    @Param({ schema: teamInWorkspaceParamsSchema }) { workspaceId, teamId }: TeamInWorkspaceParams,
    @Body({ schema: renameTeamBodySchema }) body: RenameTeamBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<TeamDetail> {
    const id = teamId.toLowerCase();
    await this.rows.one(user, workspaceId, 'team', id);
    const write = { user, workspaceId, key: keyOf(header), response };
    await this.writes.change(write, 'team.rename', { team_id: id, name: body.name });
    return this.rows.one(user, workspaceId, 'team', id);
  }

  @Get('workspaces/:workspaceId/teams/:teamId/members')
  @TokenRead()
  @ApiOkResponse({ standardSchema: teamMemberPageSchema })
  async teamMembers(
    @SignedIn() user: RequestUser,
    @Param({ schema: teamInWorkspaceParamsSchema }) { workspaceId, teamId }: TeamInWorkspaceParams,
    @Query({ schema: resourcePageQuerySchema }) query: ResourcePageQuery,
  ): Promise<TeamMemberPage> {
    const id = teamId.toLowerCase();
    await this.rows.one(user, workspaceId, 'team', id);
    return this.rows.page(user, workspaceId, 'team_member', { ...query, where: eq(teamMember.teamId, id) });
  }

  /** Puts a person of the workspace in the team, and, unless they are a guest, in its parent team. */
  @Put('workspaces/:workspaceId/teams/:teamId/members/:userId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: teamMemberSchema })
  async addTeamMember(
    @SignedIn() user: RequestUser,
    @Param({ schema: teamMemberInWorkspaceParamsSchema }) params: TeamMemberInWorkspaceParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<TeamMemberRow> {
    const { workspaceId } = params;
    const id = params.teamId.toLowerCase();
    const userId = params.userId.toLowerCase();
    await this.rows.one(user, workspaceId, 'team', id);
    const write = { user, workspaceId, key: keyOf(header), response };
    await this.writes.change(write, 'team_member.add', { team_id: id, user_id: userId });
    const added = and(eq(teamMember.teamId, id), eq(teamMember.userId, userId)) as SQL;
    return only(await this.rows.all(user, workspaceId, 'team_member', added));
  }

  /**
   * Takes the person out of the team, its sub-teams and its private projects: their issues there that they can no
   * longer see are unassigned. Removing someone who is not a member changes nothing.
   */
  @Delete('workspaces/:workspaceId/teams/:teamId/members/:userId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: doneSchema })
  async removeTeamMember(
    @SignedIn() user: RequestUser,
    @Param({ schema: teamMemberInWorkspaceParamsSchema }) params: TeamMemberInWorkspaceParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Done> {
    const id = params.teamId.toLowerCase();
    const userId = params.userId.toLowerCase();
    const { workspaceId } = params;
    const write = { user, key: keyOf(header), response };
    const inWorkspace = async () => {
      await this.rows.one(user, workspaceId, 'team', id);
      return workspaceId;
    };
    await this.writes.undo(write, inWorkspace, id, 'team_member.remove', { team_id: id, user_id: userId });
    return { id: userId };
  }

  private async shelve(
    user: RequestUser,
    projectId: string,
    key: string | undefined,
    response: Response,
    name: 'project.archive' | 'project.unarchive',
  ): Promise<ProjectDetail> {
    const id = projectId.toLowerCase();
    const workspaceId = await this.rows.locate(user, 'project', id);
    await this.writes.change({ user, workspaceId, key, response }, name, { project_id: id });
    return this.rows.one(user, workspaceId, 'project', id);
  }
}
