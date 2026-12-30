import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import {
  type CycleDetail,
  type CycleParams,
  type CycleProgress,
  cycleDetailSchema,
  cycleParamsSchema,
  cycleProgressSchema,
  type Deleted,
  deletedSchema,
  type LabelParams,
  type LabelRow,
  labelParamsSchema,
  labelRowSchema,
  type MergeLabelBody,
  mergeLabelBodySchema,
  type ReorderTeamStatusesBody,
  reorderTeamStatusesBodySchema,
  type StatusDeleteQuery,
  statusDeleteQuerySchema,
  type TeamDetail,
  type TeamInWorkspaceParams,
  type TeamStatusList,
  type TeamStatusParams,
  type TeamStatusRow,
  teamDetailSchema,
  teamInWorkspaceParamsSchema,
  teamStatusListSchema,
  teamStatusParamsSchema,
  teamStatusSchema,
  type UpdateCycleBody,
  type UpdateLabelBody,
  type UpdateTeamSettingsBody,
  type UpdateTeamStatusBody,
  updateCycleBodySchema,
  updateLabelBodySchema,
  updateTeamSettingsBodySchema,
  updateTeamStatusBodySchema,
} from '@thrustq/shared';
import { eq } from 'drizzle-orm';
import type { Response } from 'express';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { teamStatus } from '../database/schema.js';
import { fingerprint } from '../issue-api/idempotency.js';
import { keyOf } from '../issue-api/issue-api.controller.js';
import type { Step } from '../issue-api/issue-writer.service.js';
import { CycleProgressReader } from './cycle-progress.service.js';
import { ResourceController, TokenRead, TokenWrite } from './decorators.js';
import { ResourceRows } from './resource-rows.service.js';
import { ResourceWrites } from './resource-writes.service.js';

/** The fields of `updateTeamSettingsBodySchema` each mutation takes, and what the mutation calls them. */
const TEAM_SETTINGS: readonly {
  readonly name: Step['name'];
  readonly fields: readonly (readonly [keyof UpdateTeamSettingsBody, string])[];
}[] = [
  { name: 'team.set_estimate_scale', fields: [['estimate_scale', 'scale']] },
  { name: 'team.set_triage', fields: [['triage_enabled', 'enabled']] },
  {
    name: 'team.set_sla_rules',
    fields: [
      ['sla_urgent_hours', 'urgent'],
      ['sla_high_hours', 'high'],
      ['sla_medium_hours', 'medium'],
      ['sla_low_hours', 'low'],
    ],
  },
  {
    name: 'team.set_cycle_settings',
    fields: [
      ['cycles_enabled', 'cycles_enabled'],
      ['cycle_length_weeks', 'cycle_length_weeks'],
      ['cycle_start_weekday', 'cycle_start_weekday'],
    ],
  },
  {
    name: 'team.set_cycle_options',
    fields: [
      ['cycle_cooldown_weeks', 'cooldown_weeks'],
      ['cycle_auto_add', 'auto_add'],
    ],
  },
  {
    name: 'team.set_lifecycle_settings',
    fields: [
      ['auto_close_months', 'auto_close_months'],
      ['auto_archive_months', 'auto_archive_months'],
    ],
  },
];

/**
 * A team's workflow settings, statuses and cycles, and the labels (#713). Who may change what is the mutations' rule
 * (docs/architecture/permissions.md): nothing here says who is in a team or who sees it.
 */
@Controller()
@ResourceController()
export class TeamApiController {
  constructor(
    private readonly rows: ResourceRows,
    private readonly writes: ResourceWrites,
    private readonly progress: CycleProgressReader,
  ) {}

  /** A team with its settings: estimates, triage, SLA hours, cycles and automations. */
  @Get('workspaces/:workspaceId/teams/:teamId')
  @TokenRead()
  @ApiOkResponse({ standardSchema: teamDetailSchema })
  team(
    @SignedIn() user: RequestUser,
    @Param({ schema: teamInWorkspaceParamsSchema }) { workspaceId, teamId }: TeamInWorkspaceParams,
  ): Promise<TeamDetail> {
    return this.rows.one(user, workspaceId, 'team', teamId);
  }

  /**
   * Changes a team's workflow settings, one mutation per group of them: the first one refused stops the request, and
   * what came before it stays changed. Owners and admins.
   */
  @Patch('workspaces/:workspaceId/teams/:teamId/settings')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: teamDetailSchema })
  async settings(
    @SignedIn() user: RequestUser,
    @Param({ schema: teamInWorkspaceParamsSchema }) { workspaceId, teamId }: TeamInWorkspaceParams,
    @Body({ schema: updateTeamSettingsBodySchema }) body: UpdateTeamSettingsBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<TeamDetail> {
    await this.rows.one(user, workspaceId, 'team', teamId);
    const steps = TEAM_SETTINGS.flatMap(({ name, fields }) => {
      const set = fields.filter(([field]) => body[field] !== undefined);
      if (set.length === 0) return [];
      const args = Object.fromEntries(set.map(([field, argument]) => [argument, body[field]]));
      return [{ name, args: { team_id: teamId, ...args } }];
    });
    const write = { user, workspaceId, key: keyOf(header), response };
    await this.writes.run(write, fingerprint(['team.settings', teamId], body), () => steps);
    return this.rows.one(user, workspaceId, 'team', teamId);
  }

  /** Renames or recolours a status. The category never changes. Workspace owners and admins. */
  @Patch('workspaces/:workspaceId/teams/:teamId/statuses/:statusId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: teamStatusSchema })
  async updateStatus(
    @SignedIn() user: RequestUser,
    @Param({ schema: teamStatusParamsSchema }) params: TeamStatusParams,
    @Body({ schema: updateTeamStatusBodySchema }) body: UpdateTeamStatusBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<TeamStatusRow> {
    const { workspaceId, statusId } = params;
    await this.statusOfTeam(user, params);
    const write = { user, workspaceId, key: keyOf(header), response };
    await this.writes.change(write, 'team_status.update', { id: statusId, ...body });
    return this.rows.one(user, workspaceId, 'team_status', statusId);
  }

  /** Removes a status. Its issues move to `move_to_id`, a status of the same category, or to the category's first. */
  @Delete('workspaces/:workspaceId/teams/:teamId/statuses/:statusId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: deletedSchema })
  async deleteStatus(
    @SignedIn() user: RequestUser,
    @Param({ schema: teamStatusParamsSchema }) { workspaceId, teamId, statusId }: TeamStatusParams,
    @Query({ schema: statusDeleteQuerySchema }) { move_to_id }: StatusDeleteQuery,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Deleted> {
    // A status that is gone is left to the mutation, whose stored result answers a retry.
    const [status] = await this.rows.all(user, workspaceId, 'team_status', eq(teamStatus.id, statusId));
    if (status && status.team_id !== teamId) throw new NotFoundException();
    const args = { id: statusId, ...(move_to_id && { move_to_id }) };
    const write = { user, workspaceId, key: keyOf(header), response };
    await this.writes.run(write, fingerprint(['team_status.delete', teamId, statusId], args), () => [
      { name: 'team_status.delete', args },
    ]);
    return { id: statusId, deleted: true };
  }

  /** The order of one category's statuses. */
  @Put('workspaces/:workspaceId/teams/:teamId/statuses/order')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: teamStatusListSchema })
  async reorderStatuses(
    @SignedIn() user: RequestUser,
    @Param({ schema: teamInWorkspaceParamsSchema }) { workspaceId, teamId }: TeamInWorkspaceParams,
    @Body({ schema: reorderTeamStatusesBodySchema }) body: ReorderTeamStatusesBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<TeamStatusList> {
    await this.rows.one(user, workspaceId, 'team', teamId);
    const write = { user, workspaceId, key: keyOf(header), response };
    await this.writes.change(write, 'team_status.reorder', { team_id: teamId, ...body });
    const statuses = await this.rows.all(user, workspaceId, 'team_status', eq(teamStatus.teamId, teamId));
    return { statuses: statuses.sort((a, b) => a.position - b.position) };
  }

  /** A cycle with its description. */
  @Get('cycles/:cycleId')
  @TokenRead()
  @ApiOkResponse({ standardSchema: cycleDetailSchema })
  async cycle(
    @SignedIn() user: RequestUser,
    @Param({ schema: cycleParamsSchema }) { cycleId }: CycleParams,
  ): Promise<CycleDetail> {
    const workspaceId = await this.rows.locate(user, 'cycle', cycleId);
    return this.rows.one(user, workspaceId, 'cycle', cycleId);
  }

  /** How far a cycle is: scope, started and completed, day by day, and by assignee, label, priority and project. */
  @Get('cycles/:cycleId/progress')
  @TokenRead()
  @ApiOkResponse({ standardSchema: cycleProgressSchema })
  cycleProgress(
    @SignedIn() user: RequestUser,
    @Param({ schema: cycleParamsSchema }) { cycleId }: CycleParams,
  ): Promise<CycleProgress> {
    return this.progress.read(user, cycleId);
  }

  /** Changes a cycle’s dates, name and description. Dates go first: they are the change most likely to be refused. */
  @Patch('cycles/:cycleId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: cycleDetailSchema })
  async updateCycle(
    @SignedIn() user: RequestUser,
    @Param({ schema: cycleParamsSchema }) { cycleId }: CycleParams,
    @Body({ schema: updateCycleBodySchema }) body: UpdateCycleBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CycleDetail> {
    const workspaceId = await this.rows.locate(user, 'cycle', cycleId);
    const target = { cycle_id: cycleId };
    const steps: Step[] = [];
    if (body.starts_on !== undefined) {
      steps.push({ name: 'cycle.set_dates', args: { ...target, starts_on: body.starts_on, ends_on: body.ends_on } });
    }
    if (body.name !== undefined) steps.push({ name: 'cycle.rename', args: { ...target, name: body.name } });
    if (body.description !== undefined) {
      steps.push({ name: 'cycle.set_description', args: { ...target, description: body.description } });
    }
    const write = { user, workspaceId, key: keyOf(header), response };
    await this.writes.run(write, fingerprint(['cycle.update', cycleId], body), () => steps);
    return this.rows.one(user, workspaceId, 'cycle', cycleId);
  }

  /** Ends the running cycle early: its unfinished issues move on. */
  @Post('cycles/:cycleId/end')
  @TokenWrite()
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ standardSchema: cycleDetailSchema })
  async endCycle(
    @SignedIn() user: RequestUser,
    @Param({ schema: cycleParamsSchema }) { cycleId }: CycleParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<CycleDetail> {
    const workspaceId = await this.rows.locate(user, 'cycle', cycleId);
    const write = { user, workspaceId, key: keyOf(header), response };
    await this.writes.change(write, 'cycle.end', { cycle_id: cycleId });
    return this.rows.one(user, workspaceId, 'cycle', cycleId);
  }

  /** Renames, recolours, describes or groups a label. */
  @Patch('labels/:labelId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: labelRowSchema })
  async updateLabel(
    @SignedIn() user: RequestUser,
    @Param({ schema: labelParamsSchema }) { labelId }: LabelParams,
    @Body({ schema: updateLabelBodySchema }) body: UpdateLabelBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LabelRow> {
    const workspaceId = await this.rows.locate(user, 'label', labelId);
    const write = { user, workspaceId, key: keyOf(header), response };
    await this.writes.change(write, 'label.update', { label_id: labelId, ...body });
    return this.rows.one(user, workspaceId, 'label', labelId);
  }

  /** The label comes off every issue and is gone; the labels of a deleted group stay. Owners and admins. */
  @Delete('labels/:labelId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: deletedSchema })
  removeLabel(
    @SignedIn() user: RequestUser,
    @Param({ schema: labelParamsSchema }) { labelId }: LabelParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Deleted> {
    const id = labelId.toLowerCase();
    const write = { user, key: keyOf(header), response };
    return this.writes.remove(write, 'label', id, 'label.delete', { label_id: id });
  }

  /**
   * Every issue with this label gets `into_label_id` instead, and this one is gone (`label.merge`). Answers the label
   * that stays. Owners and admins.
   */
  @Post('labels/:labelId/merge')
  @TokenWrite()
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ standardSchema: labelRowSchema })
  async mergeLabel(
    @SignedIn() user: RequestUser,
    @Param({ schema: labelParamsSchema }) { labelId }: LabelParams,
    @Body({ schema: mergeLabelBodySchema }) body: MergeLabelBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LabelRow> {
    const id = labelId.toLowerCase();
    const into = body.into_label_id.toLowerCase();
    const write = { user, key: keyOf(header), response };
    await this.writes.remove(write, 'label', id, 'label.merge', { label_id: id, into_label_id: into });
    const workspaceId = await this.rows.locate(user, 'label', into);
    return this.rows.one(user, workspaceId, 'label', into);
  }

  /** 404 unless the status is one of the team the path names. */
  private async statusOfTeam(user: RequestUser, { workspaceId, teamId, statusId }: TeamStatusParams): Promise<void> {
    const status = await this.rows.one(user, workspaceId, 'team_status', statusId);
    if (status.team_id !== teamId) throw new NotFoundException();
  }
}
