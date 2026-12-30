import { Body, Controller, Delete, Get, Header, Param, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type ActingWorkspaceQuery,
  actingWorkspaceQuerySchema,
  type CreateEmailInvitations,
  type CreateEmailInvitationsResult,
  type CreateLinkInvitation,
  type CreateLinkInvitationResult,
  createEmailInvitationsResultSchema,
  createEmailInvitationsSchema,
  createLinkInvitationResultSchema,
  createLinkInvitationSchema,
  type Invitation,
  type InvitationList,
  type InvitationParams,
  invitationListSchema,
  invitationParamsSchema,
  invitationSchema,
  type ListInvitationsQuery,
  listInvitationsQuerySchema,
} from '@thrustq/shared';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { InvitationService } from './invitation.service.js';

/** F2: owners invite people to a workspace, a team or a project. Online only: invitations don't sync. */
@Controller('invitations')
@ApiUnauthorizedResponse({ description: 'Not signed in' })
@ApiForbiddenResponse({
  description: 'The person is a member or guest, or an admin acting on an owner invitation or role',
})
@ApiNotFoundResponse({
  description: 'No such workspace for this person, or the team, project or invitation is not theirs',
})
export class InvitationController {
  constructor(private readonly invitations: InvitationService) {}

  /**
   * Invites addresses by email to the workspace, or to the team or project named (F2). Each address is answered on
   * its own: invalid ones and people already there don't stop the rest. A new invitation expires in 7 days, and its
   * email is queued in the same transaction: the worker makes the token and sends it. Inviting an address that has a
   * pending invitation for the scope resends it.
   */
  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: createEmailInvitationsResultSchema })
  @ApiBadRequestResponse({ description: 'The project is not in the team named' })
  @ApiTooManyRequestsResponse({ description: 'Too many invitations from this workspace. `Retry-After` says when.' })
  inviteByEmail(
    @SignedIn() signedIn: RequestUser,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
    @Body({ schema: createEmailInvitationsSchema }) body: CreateEmailInvitations,
  ): Promise<CreateEmailInvitationsResult> {
    return this.invitations.inviteByEmail(signedIn.userId, query.workspace_id, body);
  }

  /** A single-use invitation link for the workspace, team or project. The link is in the answer and shown once. */
  @Post('link')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: createLinkInvitationResultSchema })
  @ApiBadRequestResponse({ description: 'The project is not in the team named' })
  @ApiTooManyRequestsResponse({ description: 'Too many invitations from this workspace. `Retry-After` says when.' })
  createLink(
    @SignedIn() signedIn: RequestUser,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
    @Body({ schema: createLinkInvitationSchema }) body: CreateLinkInvitation,
  ): Promise<CreateLinkInvitationResult> {
    return this.invitations.createLink(signedIn.userId, query.workspace_id, body);
  }

  /** The pending invitations (not accepted, revoked or expired), of a team or project when `teamId` or `projectId` is given. */
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: invitationListSchema })
  @ApiBadRequestResponse({ description: 'The project is not in the team named' })
  list(
    @SignedIn() signedIn: RequestUser,
    @Query({ schema: listInvitationsQuerySchema }) query: ListInvitationsQuery,
  ): Promise<InvitationList> {
    return this.invitations.listPending(signedIn.userId, query);
  }

  /** Revokes an invitation: it can't be used any more. Revoking again is fine. */
  @Delete(':invitationId')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: invitationSchema })
  @ApiConflictResponse({ description: 'The invitation was already accepted' })
  revoke(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: invitationParamsSchema }) params: InvitationParams,
  ): Promise<Invitation> {
    return this.invitations.revoke(signedIn.userId, params.invitationId);
  }
}
