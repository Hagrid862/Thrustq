import { Body, Controller, Delete, Get, Headers, Param, Patch, Post, Put, Query, Res } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import {
  type CommentTextBody,
  type CreateMilestoneBody,
  type CreateStatusUpdateBody,
  commentTextBodySchema,
  createMilestoneBodySchema,
  createStatusUpdateBodySchema,
  type Deleted,
  deletedSchema,
  type EditStatusUpdateBody,
  editStatusUpdateBodySchema,
  type Milestone,
  type MilestonePage,
  type MilestoneParams,
  milestonePageSchema,
  milestoneParamsSchema,
  milestoneSchema,
  type ProjectDetail,
  type ProjectOverviewBody,
  type ProjectParams,
  type ProjectUpdateComment,
  type ProjectUpdateCommentPage,
  type ProjectUpdateCommentParams,
  type ProjectUpdatePage,
  type ProjectUpdateParams,
  type ProjectUpdateReactionPage,
  type ProjectUpdateReactionParams,
  type ProjectUpdateRow,
  projectDetailSchema,
  projectOverviewBodySchema,
  projectParamsSchema,
  projectUpdateCommentPageSchema,
  projectUpdateCommentParamsSchema,
  projectUpdateCommentSchema,
  projectUpdatePageSchema,
  projectUpdateParamsSchema,
  projectUpdateReactionPageSchema,
  projectUpdateReactionParamsSchema,
  projectUpdateSchema,
  type ResourcePageQuery,
  resourcePageQuerySchema,
  type UpdateMilestoneBody,
  type UpdateReactionQuery,
  updateMilestoneBodySchema,
  updateReactionQuerySchema,
} from '@thrustq/shared';
import { eq } from 'drizzle-orm';
import type { Response } from 'express';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { milestone, projectUpdate, projectUpdateComment, projectUpdateReaction } from '../database/schema.js';
import { fingerprint } from '../issue-api/idempotency.js';
import { keyOf } from '../issue-api/issue-api.controller.js';
import type { Step } from '../issue-api/issue-writer.service.js';
import { ResourceController, TokenRead, TokenWrite } from './decorators.js';
import { ResourceRows } from './resource-rows.service.js';
import { ResourceWrites } from './resource-writes.service.js';

/** A project's overview, milestones and status updates, with the comments and reactions on an update (#713). */
@Controller()
@ResourceController()
export class PlanningController {
  constructor(
    private readonly rows: ResourceRows,
    private readonly writes: ResourceWrites,
  ) {}

  /** A project with its overview: description, icon, status, priority, lead and dates. */
  @Get('projects/:projectId')
  @TokenRead()
  @ApiOkResponse({ standardSchema: projectDetailSchema })
  async project(
    @SignedIn() user: RequestUser,
    @Param({ schema: projectParamsSchema }) { projectId }: ProjectParams,
  ): Promise<ProjectDetail> {
    const workspaceId = await this.rows.locate(user, 'project', projectId);
    return this.rows.one(user, workspaceId, 'project', projectId.toLowerCase());
  }

  /** Changes fields of the overview (`project.set_overview`), and the name (`project.rename`, owners and admins). */
  @Patch('projects/:projectId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: projectDetailSchema })
  async setOverview(
    @SignedIn() user: RequestUser,
    @Param({ schema: projectParamsSchema }) { projectId }: ProjectParams,
    @Body({ schema: projectOverviewBodySchema }) body: ProjectOverviewBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ProjectDetail> {
    const id = projectId.toLowerCase();
    const workspaceId = await this.rows.locate(user, 'project', id);
    const write = { user, workspaceId, key: keyOf(header), response };
    const { name, ...overview } = body;
    const steps: Step[] = [];
    // The rename goes first: it is for owners and admins, so anyone else is refused before anything changes.
    if (name !== undefined) steps.push({ name: 'project.rename', args: { project_id: id, name } });
    if (Object.values(overview).some((value) => value !== undefined)) {
      steps.push({ name: 'project.set_overview', args: { project_id: id, ...overview } });
    }
    await this.writes.run(write, fingerprint(['project.update', id], body), () => steps);
    return this.rows.one(user, workspaceId, 'project', id);
  }

  /** The milestones of a project. */
  @Get('projects/:projectId/milestones')
  @TokenRead()
  @ApiOkResponse({ standardSchema: milestonePageSchema })
  async milestones(
    @SignedIn() user: RequestUser,
    @Param({ schema: projectParamsSchema }) { projectId }: ProjectParams,
    @Query({ schema: resourcePageQuerySchema }) query: ResourcePageQuery,
  ): Promise<MilestonePage> {
    const id = projectId.toLowerCase();
    const workspaceId = await this.rows.locate(user, 'project', id);
    return this.rows.page(user, workspaceId, 'milestone', { ...query, where: eq(milestone.projectId, id) });
  }

  @Post('projects/:projectId/milestones')
  @TokenWrite()
  @ApiCreatedResponse({ standardSchema: milestoneSchema })
  async createMilestone(
    @SignedIn() user: RequestUser,
    @Param({ schema: projectParamsSchema }) { projectId }: ProjectParams,
    @Body({ schema: createMilestoneBodySchema }) body: CreateMilestoneBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Milestone> {
    const id = projectId.toLowerCase();
    const workspaceId = await this.rows.locate(user, 'project', id);
    const write = { user, workspaceId, key: keyOf(header), response };
    const made = await this.writes.create(write, 'milestone.create', { project_id: id, ...body });
    return this.rows.one(user, workspaceId, 'milestone', made);
  }

  @Patch('milestones/:milestoneId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: milestoneSchema })
  async updateMilestone(
    @SignedIn() user: RequestUser,
    @Param({ schema: milestoneParamsSchema }) { milestoneId }: MilestoneParams,
    @Body({ schema: updateMilestoneBodySchema }) body: UpdateMilestoneBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Milestone> {
    const workspaceId = await this.rows.locate(user, 'milestone', milestoneId);
    const write = { user, workspaceId, key: keyOf(header), response };
    await this.writes.change(write, 'milestone.update', { milestone_id: milestoneId, ...body });
    return this.rows.one(user, workspaceId, 'milestone', milestoneId);
  }

  /** Removes a milestone; its issues stay, without one. */
  @Delete('milestones/:milestoneId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: deletedSchema })
  deleteMilestone(
    @SignedIn() user: RequestUser,
    @Param({ schema: milestoneParamsSchema }) { milestoneId }: MilestoneParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Deleted> {
    const args = { milestone_id: milestoneId };
    return this.writes.remove(
      { user, key: keyOf(header), response },
      'milestone',
      milestoneId,
      'milestone.delete',
      args,
    );
  }

  /** The status updates of a project, newest first. */
  @Get('projects/:projectId/updates')
  @TokenRead()
  @ApiOkResponse({ standardSchema: projectUpdatePageSchema })
  async updates(
    @SignedIn() user: RequestUser,
    @Param({ schema: projectParamsSchema }) { projectId }: ProjectParams,
    @Query({ schema: resourcePageQuerySchema }) query: ResourcePageQuery,
  ): Promise<ProjectUpdatePage> {
    const id = projectId.toLowerCase();
    const workspaceId = await this.rows.locate(user, 'project', id);
    const options = { ...query, order: 'desc' as const, where: eq(projectUpdate.projectId, id) };
    return this.rows.page(user, workspaceId, 'project_update', options);
  }

  @Post('projects/:projectId/updates')
  @TokenWrite()
  @ApiCreatedResponse({ standardSchema: projectUpdateSchema })
  async createUpdate(
    @SignedIn() user: RequestUser,
    @Param({ schema: projectParamsSchema }) { projectId }: ProjectParams,
    @Body({ schema: createStatusUpdateBodySchema }) body: CreateStatusUpdateBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ProjectUpdateRow> {
    const id = projectId.toLowerCase();
    const workspaceId = await this.rows.locate(user, 'project', id);
    const write = { user, workspaceId, key: keyOf(header), response };
    const made = await this.writes.create(write, 'project_update.create', { project_id: id, ...body });
    return this.rows.one(user, workspaceId, 'project_update', made);
  }

  /** By its author. */
  @Patch('project-updates/:updateId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: projectUpdateSchema })
  async editUpdate(
    @SignedIn() user: RequestUser,
    @Param({ schema: projectUpdateParamsSchema }) { updateId }: ProjectUpdateParams,
    @Body({ schema: editStatusUpdateBodySchema }) body: EditStatusUpdateBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ProjectUpdateRow> {
    const workspaceId = await this.rows.locate(user, 'project_update', updateId);
    const write = { user, workspaceId, key: keyOf(header), response };
    await this.writes.change(write, 'project_update.edit', { project_update_id: updateId, ...body });
    return this.rows.one(user, workspaceId, 'project_update', updateId);
  }

  /** By its author, an owner or an admin. */
  @Delete('project-updates/:updateId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: deletedSchema })
  deleteUpdate(
    @SignedIn() user: RequestUser,
    @Param({ schema: projectUpdateParamsSchema }) { updateId }: ProjectUpdateParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Deleted> {
    const args = { project_update_id: updateId };
    const write = { user, key: keyOf(header), response };
    return this.writes.remove(write, 'project_update', updateId, 'project_update.delete', args);
  }

  @Get('project-updates/:updateId/comments')
  @TokenRead()
  @ApiOkResponse({ standardSchema: projectUpdateCommentPageSchema })
  async comments(
    @SignedIn() user: RequestUser,
    @Param({ schema: projectUpdateParamsSchema }) { updateId }: ProjectUpdateParams,
    @Query({ schema: resourcePageQuerySchema }) query: ResourcePageQuery,
  ): Promise<ProjectUpdateCommentPage> {
    const workspaceId = await this.rows.locate(user, 'project_update', updateId);
    const where = eq(projectUpdateComment.projectUpdateId, updateId);
    return this.rows.page(user, workspaceId, 'project_update_comment', { ...query, where });
  }

  @Post('project-updates/:updateId/comments')
  @TokenWrite()
  @ApiCreatedResponse({ standardSchema: projectUpdateCommentSchema })
  async comment(
    @SignedIn() user: RequestUser,
    @Param({ schema: projectUpdateParamsSchema }) { updateId }: ProjectUpdateParams,
    @Body({ schema: commentTextBodySchema }) body: CommentTextBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ProjectUpdateComment> {
    const workspaceId = await this.rows.locate(user, 'project_update', updateId);
    const write = { user, workspaceId, key: keyOf(header), response };
    const args = { project_update_id: updateId, ...body };
    const made = await this.writes.create(write, 'project_update_comment.create', args);
    return this.rows.one(user, workspaceId, 'project_update_comment', made);
  }

  /** By its author. */
  @Patch('project-update-comments/:commentId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: projectUpdateCommentSchema })
  async editComment(
    @SignedIn() user: RequestUser,
    @Param({ schema: projectUpdateCommentParamsSchema }) { commentId }: ProjectUpdateCommentParams,
    @Body({ schema: commentTextBodySchema }) body: CommentTextBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ProjectUpdateComment> {
    const workspaceId = await this.rows.locate(user, 'project_update_comment', commentId);
    const write = { user, workspaceId, key: keyOf(header), response };
    await this.writes.change(write, 'project_update_comment.edit', { comment_id: commentId, ...body });
    return this.rows.one(user, workspaceId, 'project_update_comment', commentId);
  }

  /** By its author, an owner or an admin. */
  @Delete('project-update-comments/:commentId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: deletedSchema })
  deleteComment(
    @SignedIn() user: RequestUser,
    @Param({ schema: projectUpdateCommentParamsSchema }) { commentId }: ProjectUpdateCommentParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Deleted> {
    const write = { user, key: keyOf(header), response };
    const args = { comment_id: commentId };
    return this.writes.remove(write, 'project_update_comment', commentId, 'project_update_comment.delete', args);
  }

  /** The reactions on an update and on its comments, one row per person and emoji. */
  @Get('project-updates/:updateId/reactions')
  @TokenRead()
  @ApiOkResponse({ standardSchema: projectUpdateReactionPageSchema })
  async reactions(
    @SignedIn() user: RequestUser,
    @Param({ schema: projectUpdateParamsSchema }) { updateId }: ProjectUpdateParams,
    @Query({ schema: resourcePageQuerySchema }) query: ResourcePageQuery,
  ): Promise<ProjectUpdateReactionPage> {
    const workspaceId = await this.rows.locate(user, 'project_update', updateId);
    const where = eq(projectUpdateReaction.projectUpdateId, updateId);
    return this.rows.page(user, workspaceId, 'project_update_reaction', { ...query, where });
  }

  /** Adds the caller’s emoji to the update, or to the comment `comment_id` names. Fine to repeat. */
  @Put('project-updates/:updateId/reactions/:emoji')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: projectUpdateReactionPageSchema })
  addReaction(
    @SignedIn() user: RequestUser,
    @Param({ schema: projectUpdateReactionParamsSchema }) params: ProjectUpdateReactionParams,
    @Query({ schema: updateReactionQuerySchema }) query: UpdateReactionQuery,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ProjectUpdateReactionPage> {
    return this.react(user, params, query, keyOf(header), response, true);
  }

  /** Takes the caller’s emoji away. One that is not there is fine. */
  @Delete('project-updates/:updateId/reactions/:emoji')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: projectUpdateReactionPageSchema })
  removeReaction(
    @SignedIn() user: RequestUser,
    @Param({ schema: projectUpdateReactionParamsSchema }) params: ProjectUpdateReactionParams,
    @Query({ schema: updateReactionQuerySchema }) query: UpdateReactionQuery,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ProjectUpdateReactionPage> {
    return this.react(user, params, query, keyOf(header), response, false);
  }

  private async react(
    user: RequestUser,
    { updateId, emoji }: ProjectUpdateReactionParams,
    { comment_id }: UpdateReactionQuery,
    key: string | undefined,
    response: Response,
    add: boolean,
  ): Promise<ProjectUpdateReactionPage> {
    const workspaceId = await this.rows.locate(user, 'project_update', updateId);
    const name = add ? 'project_update_reaction.add' : 'project_update_reaction.remove';
    const target = { project_update_id: updateId, ...(comment_id && { comment_id }), emoji };
    await this.writes.run({ user, workspaceId, key, response }, fingerprint([name, workspaceId], target), (ids) => [
      { name, args: add ? { id: ids.row('reaction'), ...target } : target },
    ]);
    const where = eq(projectUpdateReaction.projectUpdateId, updateId);
    return this.rows.page(user, workspaceId, 'project_update_reaction', { where, limit: '100' });
  }
}
