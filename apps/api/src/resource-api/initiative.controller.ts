import { Body, Controller, Delete, Get, Headers, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import {
  type CreateInitiativeBody,
  type CreateStatusUpdateBody,
  createInitiativeBodySchema,
  createStatusUpdateBodySchema,
  type Deleted,
  deletedSchema,
  type EditStatusUpdateBody,
  editStatusUpdateBodySchema,
  type Initiative,
  type InitiativeDetail,
  type InitiativePage,
  type InitiativeParams,
  type InitiativeProjectParams,
  type InitiativeUpdatePage,
  type InitiativeUpdateParams,
  type InitiativeUpdateRow,
  initiativeDetailSchema,
  initiativePageSchema,
  initiativeParamsSchema,
  initiativeProjectParamsSchema,
  initiativeSchema,
  initiativeUpdatePageSchema,
  initiativeUpdateParamsSchema,
  initiativeUpdateSchema,
  type ResourcePageQuery,
  resourcePageQuerySchema,
  type UpdateInitiativeBody,
  updateInitiativeBodySchema,
  type WorkspaceParams,
  workspaceParamsSchema,
} from '@thrustq/shared';
import { eq } from 'drizzle-orm';
import type { Response } from 'express';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { initiativeProject, initiativeUpdate } from '../database/schema.js';
import { keyOf } from '../issue-api/issue-api.controller.js';
import { ResourceController, TokenRead, TokenWrite } from './decorators.js';
import { ResourceRows } from './resource-rows.service.js';
import { ResourceWrites } from './resource-writes.service.js';

/** Initiatives, the projects in them and their status updates (#709, #713). A guest sees none. */
@Controller()
@ResourceController()
export class InitiativeController {
  constructor(
    private readonly rows: ResourceRows,
    private readonly writes: ResourceWrites,
  ) {}

  @Get('workspaces/:workspaceId/initiatives')
  @TokenRead()
  @ApiOkResponse({ standardSchema: initiativePageSchema })
  list(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) { workspaceId }: WorkspaceParams,
    @Query({ schema: resourcePageQuerySchema }) query: ResourcePageQuery,
  ): Promise<InitiativePage> {
    return this.rows.page(user, workspaceId, 'initiative', query);
  }

  @Post('workspaces/:workspaceId/initiatives')
  @TokenWrite()
  @ApiCreatedResponse({ standardSchema: initiativeSchema })
  async create(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) { workspaceId }: WorkspaceParams,
    @Body({ schema: createInitiativeBodySchema }) body: CreateInitiativeBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Initiative> {
    const write = { user, workspaceId, key: keyOf(header), response };
    const made = await this.writes.create(write, 'initiative.create', body);
    return this.rows.one(user, workspaceId, 'initiative', made);
  }

  /** An initiative with the projects in it that the caller sees. */
  @Get('initiatives/:initiativeId')
  @TokenRead()
  @ApiOkResponse({ standardSchema: initiativeDetailSchema })
  async get(
    @SignedIn() user: RequestUser,
    @Param({ schema: initiativeParamsSchema }) { initiativeId }: InitiativeParams,
  ): Promise<InitiativeDetail> {
    const workspaceId = await this.rows.locate(user, 'initiative', initiativeId);
    return this.detail(user, workspaceId, initiativeId);
  }

  @Patch('initiatives/:initiativeId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: initiativeDetailSchema })
  async update(
    @SignedIn() user: RequestUser,
    @Param({ schema: initiativeParamsSchema }) { initiativeId }: InitiativeParams,
    @Body({ schema: updateInitiativeBodySchema }) body: UpdateInitiativeBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<InitiativeDetail> {
    const workspaceId = await this.rows.locate(user, 'initiative', initiativeId);
    const write = { user, workspaceId, key: keyOf(header), response };
    await this.writes.change(write, 'initiative.update', { initiative_id: initiativeId, ...body });
    return this.detail(user, workspaceId, initiativeId);
  }

  /** By its creator or an owner. Its projects stay; its updates go with it. */
  @Delete('initiatives/:initiativeId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: deletedSchema })
  remove(
    @SignedIn() user: RequestUser,
    @Param({ schema: initiativeParamsSchema }) { initiativeId }: InitiativeParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Deleted> {
    const write = { user, key: keyOf(header), response };
    const args = { initiative_id: initiativeId };
    return this.writes.remove(write, 'initiative', initiativeId, 'initiative.delete', args);
  }

  /** Puts a project the caller sees into the initiative. Fine to repeat. */
  @Put('initiatives/:initiativeId/projects/:projectId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: initiativeDetailSchema })
  addProject(
    @SignedIn() user: RequestUser,
    @Param({ schema: initiativeProjectParamsSchema }) params: InitiativeProjectParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<InitiativeDetail> {
    return this.project(user, params, keyOf(header), response, 'initiative.add_project');
  }

  @Delete('initiatives/:initiativeId/projects/:projectId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: initiativeDetailSchema })
  removeProject(
    @SignedIn() user: RequestUser,
    @Param({ schema: initiativeProjectParamsSchema }) params: InitiativeProjectParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<InitiativeDetail> {
    return this.project(user, params, keyOf(header), response, 'initiative.remove_project');
  }

  /** The status updates of an initiative, newest first. */
  @Get('initiatives/:initiativeId/updates')
  @TokenRead()
  @ApiOkResponse({ standardSchema: initiativeUpdatePageSchema })
  async updates(
    @SignedIn() user: RequestUser,
    @Param({ schema: initiativeParamsSchema }) { initiativeId }: InitiativeParams,
    @Query({ schema: resourcePageQuerySchema }) query: ResourcePageQuery,
  ): Promise<InitiativeUpdatePage> {
    const workspaceId = await this.rows.locate(user, 'initiative', initiativeId);
    const options = { ...query, order: 'desc' as const, where: eq(initiativeUpdate.initiativeId, initiativeId) };
    return this.rows.page(user, workspaceId, 'initiative_update', options);
  }

  @Post('initiatives/:initiativeId/updates')
  @TokenWrite()
  @ApiCreatedResponse({ standardSchema: initiativeUpdateSchema })
  async createUpdate(
    @SignedIn() user: RequestUser,
    @Param({ schema: initiativeParamsSchema }) { initiativeId }: InitiativeParams,
    @Body({ schema: createStatusUpdateBodySchema }) body: CreateStatusUpdateBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<InitiativeUpdateRow> {
    const workspaceId = await this.rows.locate(user, 'initiative', initiativeId);
    const write = { user, workspaceId, key: keyOf(header), response };
    const args = { initiative_id: initiativeId, ...body };
    const made = await this.writes.create(write, 'initiative_update.create', args);
    return this.rows.one(user, workspaceId, 'initiative_update', made);
  }

  /** By its author. */
  @Patch('initiative-updates/:updateId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: initiativeUpdateSchema })
  async editUpdate(
    @SignedIn() user: RequestUser,
    @Param({ schema: initiativeUpdateParamsSchema }) { updateId }: InitiativeUpdateParams,
    @Body({ schema: editStatusUpdateBodySchema }) body: EditStatusUpdateBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<InitiativeUpdateRow> {
    const workspaceId = await this.rows.locate(user, 'initiative_update', updateId);
    const write = { user, workspaceId, key: keyOf(header), response };
    await this.writes.change(write, 'initiative_update.edit', { initiative_update_id: updateId, ...body });
    return this.rows.one(user, workspaceId, 'initiative_update', updateId);
  }

  /** By its author or an owner. */
  @Delete('initiative-updates/:updateId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: deletedSchema })
  deleteUpdate(
    @SignedIn() user: RequestUser,
    @Param({ schema: initiativeUpdateParamsSchema }) { updateId }: InitiativeUpdateParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Deleted> {
    const write = { user, key: keyOf(header), response };
    const args = { initiative_update_id: updateId };
    return this.writes.remove(write, 'initiative_update', updateId, 'initiative_update.delete', args);
  }

  private async detail(user: RequestUser, workspaceId: string, id: string): Promise<InitiativeDetail> {
    const row = await this.rows.one(user, workspaceId, 'initiative', id);
    const links = await this.rows.all(user, workspaceId, 'initiative_project', eq(initiativeProject.initiativeId, id));
    return { ...row, project_ids: links.map((link) => link.project_id) };
  }

  private async project(
    user: RequestUser,
    { initiativeId, projectId }: InitiativeProjectParams,
    key: string | undefined,
    response: Response,
    name: 'initiative.add_project' | 'initiative.remove_project',
  ): Promise<InitiativeDetail> {
    const workspaceId = await this.rows.locate(user, 'initiative', initiativeId);
    const write = { user, workspaceId, key, response };
    await this.writes.change(write, name, { initiative_id: initiativeId, project_id: projectId });
    return this.detail(user, workspaceId, initiativeId);
  }
}
