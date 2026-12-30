import { Body, Controller, Get, Header, HttpCode, Param, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type ProjectAccessImpact,
  type ProjectAccessImpactRequest,
  type ProjectMemberParams,
  type ProjectMemberRemovalImpact,
  type ProjectParams,
  projectAccessImpactRequestSchema,
  projectAccessImpactSchema,
  projectMemberParamsSchema,
  projectMemberRemovalImpactSchema,
  projectParamsSchema,
} from '@thrustq/shared';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { ProjectService } from './project.service.js';

@Controller('projects')
export class ProjectController {
  constructor(private readonly projects: ProjectService) {}

  /**
   * The impact of `project.set_access`, for the confirm dialog (F5): who would lose access to the project and how many
   * issues would be unassigned (D9). A dry run of the mutation: nothing changes. A `POST` because the "who stays" list
   * can hold 500 ids. Owners and admins. Online, like the mutation.
   */
  @Post(':projectId/access-impact')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: projectAccessImpactSchema })
  @ApiBadRequestResponse({ description: 'A person on the "who stays" list is not in the project’s team' })
  @ApiUnauthorizedResponse({ description: 'Not signed in' })
  @ApiForbiddenResponse({ description: 'The person sees the project but is not an owner or admin' })
  @ApiNotFoundResponse({ description: 'No such project in the person’s workspace, or they cannot see it' })
  @ApiConflictResponse({ description: 'The Triage project is always public (D21)' })
  accessImpact(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: projectParamsSchema }) params: ProjectParams,
    @Body({ schema: projectAccessImpactRequestSchema }) body: ProjectAccessImpactRequest,
  ): Promise<ProjectAccessImpact> {
    return this.projects.accessImpact(signedIn.userId, params.projectId, body);
  }

  /**
   * The impact of removing a person from a private project, for the confirm dialog (F15): how many issues would be
   * unassigned (D9). A dry run of the member removal: nothing changes. Owners and admins. Online, like the mutation.
   */
  @Get(':projectId/members/:userId/removal-impact')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: projectMemberRemovalImpactSchema })
  @ApiUnauthorizedResponse({ description: 'Not signed in' })
  @ApiForbiddenResponse({ description: 'The person sees the project but is not an owner or admin' })
  @ApiNotFoundResponse({ description: 'No such project in the person’s workspace, or they cannot see it' })
  @ApiConflictResponse({ description: 'The project is public: it has no member list (D20)' })
  removalImpact(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: projectMemberParamsSchema }) params: ProjectMemberParams,
  ): Promise<ProjectMemberRemovalImpact> {
    return this.projects.removalImpact(signedIn.userId, params.projectId, params.userId);
  }
}
