import { Body, Controller, Delete, Get, Headers, Param, Patch, Post, Query, Res } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import {
  type CreateDashboardBody,
  type CreateTemplateBody,
  type CreateViewBody,
  createDashboardBodySchema,
  createTemplateBodySchema,
  createViewBodySchema,
  type Dashboard,
  type DashboardPage,
  type DashboardParams,
  type Deleted,
  dashboardPageSchema,
  dashboardParamsSchema,
  dashboardSchema,
  deletedSchema,
  type ResourcePageQuery,
  resourcePageQuerySchema,
  type Template,
  type TemplateListQuery,
  type TemplatePage,
  type TemplateParams,
  templateListQuerySchema,
  templatePageSchema,
  templateParamsSchema,
  templateSchema,
  type UpdateDashboardBody,
  type UpdateTemplateBody,
  type UpdateViewBody,
  updateDashboardBodySchema,
  updateTemplateBodySchema,
  updateViewBodySchema,
  type View,
  type ViewPage,
  type ViewParams,
  viewPageSchema,
  viewParamsSchema,
  viewSchema,
  type WorkspaceParams,
  workspaceParamsSchema,
} from '@thrustq/shared';
import { eq } from 'drizzle-orm';
import type { Response } from 'express';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { issueTemplate } from '../database/schema.js';
import { fingerprint } from '../issue-api/idempotency.js';
import { keyOf } from '../issue-api/issue-api.controller.js';
import type { Step } from '../issue-api/issue-writer.service.js';
import { ResourceController, TokenRead, TokenWrite } from './decorators.js';
import { ResourceRows } from './resource-rows.service.js';
import { ResourceWrites } from './resource-writes.service.js';

/** What a new template holds where the request says nothing. */
const EMPTY_TEMPLATE = {
  title: '',
  description: '',
  status: null,
  status_id: null,
  priority: null,
  estimate: null,
  assignee_id: null,
  label_ids: [],
  project_id: null,
  due_in_days: null,
  sub_issues: [],
  repeat: null,
};

/** A stored template as the fields an update sends: the mutation replaces all of them. */
function fieldsOf(row: Template): Record<string, unknown> {
  const { repeat_unit: unit, repeat_every: every, repeat_from: from } = row;
  return {
    name: row.name,
    title: row.title,
    description: row.description,
    status: row.status,
    status_id: row.status_id,
    priority: row.priority,
    estimate: row.estimate,
    assignee_id: row.assignee_id,
    label_ids: row.label_ids,
    project_id: row.project_id,
    due_in_days: row.due_in_days,
    sub_issues: row.sub_issues,
    repeat: unit && every && from ? { unit, every, from } : null,
  };
}

/** Issue templates with their schedules (#703), saved views with their filters, and dashboards of Insights (#713). */
@Controller()
@ResourceController()
export class TemplateViewController {
  constructor(
    private readonly rows: ResourceRows,
    private readonly writes: ResourceWrites,
  ) {}

  /** The templates the caller sees. A template with `repeat_unit` is a recurring issue. */
  @Get('workspaces/:workspaceId/templates')
  @TokenRead()
  @ApiOkResponse({ standardSchema: templatePageSchema })
  templates(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) { workspaceId }: WorkspaceParams,
    @Query({ schema: templateListQuerySchema }) { team_id, ...paging }: TemplateListQuery,
  ): Promise<TemplatePage> {
    const where = team_id === undefined ? undefined : eq(issueTemplate.teamId, team_id);
    return this.rows.page(user, workspaceId, 'issue_template', { ...paging, where });
  }

  @Post('workspaces/:workspaceId/templates')
  @TokenWrite()
  @ApiCreatedResponse({ standardSchema: templateSchema })
  async createTemplate(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) { workspaceId }: WorkspaceParams,
    @Body({ schema: createTemplateBodySchema }) body: CreateTemplateBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Template> {
    const write = { user, workspaceId, key: keyOf(header), response };
    const args = { team_id: null, ...EMPTY_TEMPLATE, ...body };
    const made = await this.writes.create(write, 'issue_template.create', args);
    return this.rows.one(user, workspaceId, 'issue_template', made);
  }

  @Get('templates/:templateId')
  @TokenRead()
  @ApiOkResponse({ standardSchema: templateSchema })
  async template(
    @SignedIn() user: RequestUser,
    @Param({ schema: templateParamsSchema }) { templateId }: TemplateParams,
  ): Promise<Template> {
    const workspaceId = await this.rows.locate(user, 'issue_template', templateId);
    return this.rows.one(user, workspaceId, 'issue_template', templateId);
  }

  /** Changes the fields sent; `repeat: null` stops a recurring issue. */
  @Patch('templates/:templateId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: templateSchema })
  async updateTemplate(
    @SignedIn() user: RequestUser,
    @Param({ schema: templateParamsSchema }) { templateId }: TemplateParams,
    @Body({ schema: updateTemplateBodySchema }) body: UpdateTemplateBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Template> {
    const workspaceId = await this.rows.locate(user, 'issue_template', templateId);
    const write = { user, workspaceId, key: keyOf(header), response };
    await this.writes.run(write, fingerprint(['issue_template.update', templateId], body), async () => {
      const current = await this.rows.one(user, workspaceId, 'issue_template', templateId);
      const { status_id, ...kept } = fieldsOf(current);
      // The mutation lets a status of the team win over the category, so the stored one is sent only when the request
      // names no category: then the mutation keeps it while the category is the same.
      const stored = body.status === undefined ? { ...kept, status_id } : kept;
      const args = { template_id: templateId, ...stored, ...body };
      return [{ name: 'issue_template.update', args }];
    });
    return this.rows.one(user, workspaceId, 'issue_template', templateId);
  }

  @Delete('templates/:templateId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: deletedSchema })
  deleteTemplate(
    @SignedIn() user: RequestUser,
    @Param({ schema: templateParamsSchema }) { templateId }: TemplateParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Deleted> {
    const write = { user, key: keyOf(header), response };
    const args = { template_id: templateId };
    return this.writes.remove(write, 'issue_template', templateId, 'issue_template.delete', args);
  }

  /** The saved views the caller sees: their own and those shared with their teams. */
  @Get('workspaces/:workspaceId/views')
  @TokenRead()
  @ApiOkResponse({ standardSchema: viewPageSchema })
  views(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) { workspaceId }: WorkspaceParams,
    @Query({ schema: resourcePageQuerySchema }) query: ResourcePageQuery,
  ): Promise<ViewPage> {
    return this.rows.page(user, workspaceId, 'saved_view', query);
  }

  @Post('workspaces/:workspaceId/views')
  @TokenWrite()
  @ApiCreatedResponse({ standardSchema: viewSchema })
  async createView(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) { workspaceId }: WorkspaceParams,
    @Body({ schema: createViewBodySchema }) body: CreateViewBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<View> {
    const write = { user, workspaceId, key: keyOf(header), response };
    const args = { ...body, layout: body.layout ?? 'list' };
    const made = await this.writes.create(write, 'saved_view.create', args);
    return this.rows.one(user, workspaceId, 'saved_view', made);
  }

  @Get('views/:viewId')
  @TokenRead()
  @ApiOkResponse({ standardSchema: viewSchema })
  async view(
    @SignedIn() user: RequestUser,
    @Param({ schema: viewParamsSchema }) { viewId }: ViewParams,
  ): Promise<View> {
    const workspaceId = await this.rows.locate(user, 'saved_view', viewId);
    return this.rows.one(user, workspaceId, 'saved_view', viewId);
  }

  /** Changes the name, filters, layout, display options or sharing of a view of the caller’s own. */
  @Patch('views/:viewId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: viewSchema })
  async updateView(
    @SignedIn() user: RequestUser,
    @Param({ schema: viewParamsSchema }) { viewId }: ViewParams,
    @Body({ schema: updateViewBodySchema }) body: UpdateViewBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<View> {
    const workspaceId = await this.rows.locate(user, 'saved_view', viewId);
    const target = { saved_view_id: viewId };
    const { name, filters, layout, display, shared_with_team_id } = body;
    const steps: Step[] = [];
    const share: Step | undefined =
      shared_with_team_id === undefined
        ? undefined
        : { name: 'saved_view.set_sharing', args: { ...target, team_id: shared_with_team_id } };
    // Making it personal comes first and sharing it last, so the team is never shown a change meant for after or before.
    if (share && shared_with_team_id === null) steps.push(share);
    if (name !== undefined || filters !== undefined || layout !== undefined) {
      steps.push({ name: 'saved_view.update', args: { ...target, name, filters, layout } });
    }
    if (display !== undefined) steps.push({ name: 'saved_view.set_display', args: { ...target, display } });
    if (share && shared_with_team_id !== null) steps.push(share);
    const write = { user, workspaceId, key: keyOf(header), response };
    await this.writes.run(write, fingerprint(['saved_view.update', viewId], body), () => steps);
    return this.rows.one(user, workspaceId, 'saved_view', viewId);
  }

  @Delete('views/:viewId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: deletedSchema })
  deleteView(
    @SignedIn() user: RequestUser,
    @Param({ schema: viewParamsSchema }) { viewId }: ViewParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Deleted> {
    const write = { user, key: keyOf(header), response };
    return this.writes.remove(write, 'saved_view', viewId, 'saved_view.delete', { saved_view_id: viewId });
  }

  /** The dashboards the caller sees: their own and those shared with their teams. */
  @Get('workspaces/:workspaceId/dashboards')
  @TokenRead()
  @ApiOkResponse({ standardSchema: dashboardPageSchema })
  dashboards(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) { workspaceId }: WorkspaceParams,
    @Query({ schema: resourcePageQuerySchema }) query: ResourcePageQuery,
  ): Promise<DashboardPage> {
    return this.rows.page(user, workspaceId, 'dashboard', query);
  }

  @Post('workspaces/:workspaceId/dashboards')
  @TokenWrite()
  @ApiCreatedResponse({ standardSchema: dashboardSchema })
  async createDashboard(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) { workspaceId }: WorkspaceParams,
    @Body({ schema: createDashboardBodySchema }) body: CreateDashboardBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Dashboard> {
    const write = { user, workspaceId, key: keyOf(header), response };
    const made = await this.writes.create(write, 'dashboard.create', { charts: [], ...body });
    return this.rows.one(user, workspaceId, 'dashboard', made);
  }

  @Get('dashboards/:dashboardId')
  @TokenRead()
  @ApiOkResponse({ standardSchema: dashboardSchema })
  async dashboard(
    @SignedIn() user: RequestUser,
    @Param({ schema: dashboardParamsSchema }) { dashboardId }: DashboardParams,
  ): Promise<Dashboard> {
    const workspaceId = await this.rows.locate(user, 'dashboard', dashboardId);
    return this.rows.one(user, workspaceId, 'dashboard', dashboardId);
  }

  /** Changes the name, one chart more or less, or the sharing of a dashboard of the caller’s own. */
  @Patch('dashboards/:dashboardId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: dashboardSchema })
  async updateDashboard(
    @SignedIn() user: RequestUser,
    @Param({ schema: dashboardParamsSchema }) { dashboardId }: DashboardParams,
    @Body({ schema: updateDashboardBodySchema }) body: UpdateDashboardBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Dashboard> {
    const workspaceId = await this.rows.locate(user, 'dashboard', dashboardId);
    const target = { dashboard_id: dashboardId };
    const { name, add_chart, remove_chart, shared_with_team_id } = body;
    const steps: Step[] = [];
    const share: Step | undefined =
      shared_with_team_id === undefined
        ? undefined
        : { name: 'dashboard.set_sharing', args: { ...target, team_id: shared_with_team_id } };
    // Making it personal comes first and sharing it last, so the team is never shown a change meant for after or before.
    if (share && shared_with_team_id === null) steps.push(share);
    if (name !== undefined) steps.push({ name: 'dashboard.rename', args: { ...target, name } });
    // Removed first, so that a full dashboard can swap a chart in one request.
    if (remove_chart !== undefined) {
      steps.push({ name: 'dashboard.remove_chart', args: { ...target, chart: remove_chart } });
    }
    if (add_chart !== undefined) steps.push({ name: 'dashboard.add_chart', args: { ...target, chart: add_chart } });
    if (share && shared_with_team_id !== null) steps.push(share);
    const write = { user, workspaceId, key: keyOf(header), response };
    await this.writes.run(write, fingerprint(['dashboard.update', dashboardId], body), () => steps);
    return this.rows.one(user, workspaceId, 'dashboard', dashboardId);
  }

  @Delete('dashboards/:dashboardId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: deletedSchema })
  deleteDashboard(
    @SignedIn() user: RequestUser,
    @Param({ schema: dashboardParamsSchema }) { dashboardId }: DashboardParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Deleted> {
    const write = { user, key: keyOf(header), response };
    const args = { dashboard_id: dashboardId };
    return this.writes.remove(write, 'dashboard', dashboardId, 'dashboard.delete', args);
  }
}
