import { Controller, Get, Header, Param } from '@nestjs/common';
import { ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import {
  type TeamMemberParams,
  type TeamMemberRemovalImpact,
  teamMemberParamsSchema,
  teamMemberRemovalImpactSchema,
} from '@thrustq/shared';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { TeamService } from './team.service.js';

@Controller('teams')
export class TeamController {
  constructor(private readonly teams: TeamService) {}

  /**
   * The impact of removing a person from a team, for the confirm dialog (F15): how many of the team's projects they
   * would lose and how many issues would be unassigned (D9). A dry run of the removal mutation: nothing changes.
   * Owners and admins. Online, like the mutation.
   */
  @Get(':teamId/members/:userId/removal-impact')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: teamMemberRemovalImpactSchema })
  @ApiUnauthorizedResponse({ description: 'Not signed in' })
  @ApiForbiddenResponse({ description: 'The person sees the team but is not an owner or admin' })
  @ApiNotFoundResponse({ description: 'No such team in the person’s workspace, or they cannot see it' })
  removalImpact(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: teamMemberParamsSchema }) params: TeamMemberParams,
  ): Promise<TeamMemberRemovalImpact> {
    return this.teams.removalImpact(signedIn.userId, params.teamId, params.userId);
  }
}
