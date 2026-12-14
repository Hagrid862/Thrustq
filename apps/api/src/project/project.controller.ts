import { Body, Controller, Header, HttpCode, Param, Post } from '@nestjs/common';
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
  type ProjectParams,
  projectAccessImpactRequestSchema,
  projectAccessImpactSchema,
  projectParamsSchema,
} from '@thrustq/shared';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { Reads } from '../actor/token-scope.guard.js';
import { ProjectService } from './project.service.js';

@Controller('projects')
export class ProjectController {
  constructor(private readonly projects: ProjectService) {}

  /**
   * The impact of `project.set_access`, for the confirm dialog (F5): who would lose access to the project and how many
   * issues would be unassigned (D9). A dry run of the mutation: nothing changes. A `POST` because the "who stays" list
   * can hold 500 ids. Owners only. Online, like the mutation.
   */
  @Post(':projectId/access-impact')
  // A dry run, a POST only for its body: a token with `read` scope may use it.
  @Reads()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: projectAccessImpactSchema })
  @ApiBadRequestResponse({ description: 'A person on the "who stays" list is not in the project’s team' })
  @ApiUnauthorizedResponse({ description: 'Not signed in' })
  @ApiForbiddenResponse({ description: 'The person sees the project but is not an owner (D3)' })
  @ApiNotFoundResponse({ description: 'No such project in the person’s workspace, or they cannot see it' })
  @ApiConflictResponse({ description: 'The Triage project is always public (D21)' })
  accessImpact(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: projectParamsSchema }) params: ProjectParams,
    @Body({ schema: projectAccessImpactRequestSchema }) body: ProjectAccessImpactRequest,
  ): Promise<ProjectAccessImpact> {
    return this.projects.accessImpact(signedIn.userId, params.projectId, body);
  }
}
