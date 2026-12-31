import { Body, Controller, Delete, Get, Header, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import { ApiConflictResponse, ApiNotFoundResponse, ApiOkResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import {
  type ActingWorkspaceQuery,
  actingWorkspaceQuerySchema,
  type GithubAccount,
  type GithubAuthorize,
  type GithubCode,
  githubAccountSchema,
  githubAuthorizeSchema,
  githubCodeSchema,
} from '@thrustq/shared';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { GithubAccountService } from './github-account.service.js';
import { GithubAppEnabled } from './github-app-enabled.guard.js';

/** The signed-in person's connected GitHub account in a workspace. Browser session only. */
@Controller('me/github-account')
@UseGuards(GithubAppEnabled)
@ApiUnauthorizedResponse({ description: 'Not signed in' })
@ApiNotFoundResponse({ description: 'No such workspace for this person, or it has no GitHub App' })
export class GithubAccountController {
  constructor(private readonly accounts: GithubAccountService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: githubAccountSchema })
  get(
    @SignedIn() signedIn: RequestUser,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
  ): Promise<GithubAccount> {
    return this.accounts.get(signedIn.userId, query.workspace_id);
  }

  /** Where to send the browser to sign in to GitHub. */
  @Post('authorize')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: githubAuthorizeSchema })
  authorize(
    @SignedIn() signedIn: RequestUser,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
  ): Promise<GithubAuthorize> {
    return this.accounts.authorize(signedIn.userId, query.workspace_id);
  }

  /** Back from GitHub with the code of the sign-in. */
  @Post()
  @HttpCode(200)
  @ApiOkResponse({ standardSchema: githubAccountSchema })
  @ApiConflictResponse({ description: 'Connected to another member, or GitHub did not take the sign-in' })
  connect(
    @SignedIn() signedIn: RequestUser,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
    @Body({ schema: githubCodeSchema }) body: GithubCode,
  ): Promise<GithubAccount> {
    return this.accounts.connect(signedIn.userId, query.workspace_id, body);
  }

  @Delete()
  @ApiOkResponse({ standardSchema: githubAccountSchema })
  disconnect(
    @SignedIn() signedIn: RequestUser,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
  ): Promise<GithubAccount> {
    return this.accounts.disconnect(signedIn.userId, query.workspace_id);
  }
}
