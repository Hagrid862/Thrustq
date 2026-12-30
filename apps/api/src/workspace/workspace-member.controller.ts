import { Controller, Get, Header, Param } from '@nestjs/common';
import { ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import {
  type WorkspaceMemberParams,
  type WorkspaceMemberRemovalImpact,
  workspaceMemberParamsSchema,
  workspaceMemberRemovalImpactSchema,
} from '@thrustq/shared';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { WorkspaceMemberService } from './workspace-member.service.js';

@Controller('workspaces')
export class WorkspaceMemberController {
  constructor(private readonly members: WorkspaceMemberService) {}

  /**
   * The impact of removing a person from the workspace, for the confirm dialog (F15): how many projects they would
   * lose and how many issues would be unassigned (D9). A dry run of the removal: nothing changes. Owners and admins
   * only. Online, like the mutation.
   */
  @Get(':workspaceId/members/:userId/removal-impact')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: workspaceMemberRemovalImpactSchema })
  @ApiUnauthorizedResponse({ description: 'Not signed in' })
  @ApiForbiddenResponse({ description: 'The person is a member or guest, or an admin asking about an owner' })
  @ApiNotFoundResponse({ description: 'No such workspace, or the person is not a current member of it' })
  removalImpact(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: workspaceMemberParamsSchema }) params: WorkspaceMemberParams,
  ): Promise<WorkspaceMemberRemovalImpact> {
    return this.members.removalImpact(signedIn.userId, params.workspaceId, params.userId);
  }
}
