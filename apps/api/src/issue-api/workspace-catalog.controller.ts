import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type CycleList,
  type CycleListQuery,
  cycleListQuerySchema,
  cycleListSchema,
  ISSUE_API_PAGE_DEFAULT,
  type LabelList,
  labelListSchema,
  type MemberList,
  memberListSchema,
  type ProjectList,
  type ProjectListQuery,
  projectListQuerySchema,
  projectListSchema,
  type SearchQuery,
  type SearchResult,
  type StatusList,
  searchQuerySchema,
  searchResultSchema,
  statusListSchema,
  type TeamList,
  teamListQuerySchema,
  teamListSchema,
  type WorkspaceParams,
  workspaceParamsSchema,
} from '@thrustq/shared';
import { AllowApiToken, SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { IssueSearch } from './issue-search.service.js';
import { WorkspaceCatalog } from './workspace-catalog.service.js';

/**
 * What a client needs to name things in an issue write: the teams, projects, people, labels and statuses of a
 * workspace, and the search of the command menu. Read-only, open to any token.
 */
@Controller('workspaces/:workspaceId')
@ApiUnauthorizedResponse({ description: 'Not signed in, or the token is unknown, revoked or expired' })
@ApiNotFoundResponse({ description: 'No such workspace, or the caller is not a current member of it' })
export class WorkspaceCatalogController {
  constructor(
    private readonly catalog: WorkspaceCatalog,
    private readonly search: IssueSearch,
  ) {}

  /** The teams the caller can see: every team for an owner; else their own, and public ones unless a guest. */
  @Get('teams')
  @AllowApiToken('read')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: teamListSchema })
  teams(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) params: WorkspaceParams,
    @Query({ schema: teamListQuerySchema }) _query: Record<string, never>,
  ): Promise<TeamList> {
    return this.catalog.teams(user.userId, params.workspaceId);
  }

  /** The projects the caller can see, archived ones too. `team_id` narrows them to one team. */
  @Get('projects')
  @AllowApiToken('read')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: projectListSchema })
  projects(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) params: WorkspaceParams,
    @Query({ schema: projectListQuerySchema }) query: ProjectListQuery,
  ): Promise<ProjectList> {
    return this.catalog.projects(user.userId, params.workspaceId, query.team_id);
  }

  /**
   * The cycles of the teams the caller can see, newest first within a team. `team_id` narrows them to teams (a team the
   * caller can't see is an empty list), `current=true` to the running cycles and `current=false` to the others.
   */
  @Get('cycles')
  @AllowApiToken('read')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: cycleListSchema })
  @ApiBadRequestResponse({ description: '`team_id`, `current` or `state` is not valid' })
  cycles(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) params: WorkspaceParams,
    @Query({ schema: cycleListQuerySchema }) query: CycleListQuery,
  ): Promise<CycleList> {
    return this.catalog.cycles(user.userId, params.workspaceId, query);
  }

  /** The current members of the workspace, with their role. Someone who has left is not listed. */
  @Get('members')
  @AllowApiToken('read')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: memberListSchema })
  members(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) params: WorkspaceParams,
  ): Promise<MemberList> {
    return this.catalog.members(user.userId, params.workspaceId);
  }

  /** The labels of the workspace. */
  @Get('labels')
  @AllowApiToken('read')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: labelListSchema })
  labels(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) params: WorkspaceParams,
  ): Promise<LabelList> {
    return this.catalog.labels(user.userId, params.workspaceId);
  }

  /** The fixed statuses, in workflow order, and the priorities, highest first. */
  @Get('statuses')
  @AllowApiToken('read')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: statusListSchema })
  statuses(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) params: WorkspaceParams,
  ): Promise<StatusList> {
    return this.catalog.statuses(user.userId, params.workspaceId);
  }

  /**
   * Finds issues by what a person types, as the command menu does: by key (`web-42`, an old key too), then by words of
   * the title, the description and the comments, best first. At most `limit` (default 50, at most 100).
   */
  @Get('search')
  @AllowApiToken('read')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: searchResultSchema })
  @ApiBadRequestResponse({ description: '`q` is missing, empty or too long' })
  @ApiServiceUnavailableResponse({ description: 'The search took over 5 s and was cancelled' })
  find(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) params: WorkspaceParams,
    @Query({ schema: searchQuerySchema }) query: SearchQuery,
  ): Promise<SearchResult> {
    const limit = query.limit === undefined ? ISSUE_API_PAGE_DEFAULT : Number(query.limit);
    return this.search.search(user.userId, params.workspaceId, query.q, limit);
  }
}
