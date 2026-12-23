import { Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type GitAutomation,
  type GitAutomationParams,
  type GithubIntegration,
  type GithubIntegrationState,
  type GithubIntegrationWithSecret,
  type GitSettings,
  gitAutomationParamsSchema,
  gitAutomationSchema,
  githubIntegrationSchema,
  githubIntegrationStateSchema,
  githubIntegrationWithSecretSchema,
  gitSettingsSchema,
  type UpdateGithubIntegration,
  type UpdateGitSettings,
  updateGithubIntegrationSchema,
  updateGitSettingsSchema,
} from '@thrustq/shared';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { GithubSettings } from './github-settings.service.js';

/** The GitHub integration of the signed-in owner's workspace. Browser session only; online only. */
@Controller()
@ApiUnauthorizedResponse({ description: 'Not signed in' })
@ApiForbiddenResponse({ description: 'The person is a member, not an owner (D3), or the request used an API token' })
@ApiNotFoundResponse({ description: 'The person is in no workspace, or there is no such integration or team' })
export class GithubSettingsController {
  constructor(private readonly settings: GithubSettings) {}

  /** The integration, or `null`. Never the secret. */
  @Get('integrations/github')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: githubIntegrationStateSchema })
  get(@SignedIn() signedIn: RequestUser): Promise<GithubIntegrationState> {
    return this.settings.get(signedIn.userId);
  }

  /** Connects: the payload URL and the secret to give GitHub. The secret is shown once. */
  @Post('integrations/github')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: githubIntegrationWithSecretSchema })
  @ApiConflictResponse({ description: 'GitHub is already connected' })
  create(@SignedIn() signedIn: RequestUser): Promise<GithubIntegrationWithSecret> {
    return this.settings.create(signedIn.userId);
  }

  @Patch('integrations/github')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: githubIntegrationSchema })
  update(
    @SignedIn() signedIn: RequestUser,
    @Body({ schema: updateGithubIntegrationSchema }) body: UpdateGithubIntegration,
  ): Promise<GithubIntegration> {
    return this.settings.update(signedIn.userId, body);
  }

  /** Makes a new signing secret, shown once. The old one stops working at once. */
  @Post('integrations/github/rotate-secret')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: githubIntegrationWithSecretSchema })
  rotateSecret(@SignedIn() signedIn: RequestUser): Promise<GithubIntegrationWithSecret> {
    return this.settings.rotateSecret(signedIn.userId);
  }

  /** Disconnects. Links already made stay on their issues. */
  @Delete('integrations/github')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: githubIntegrationStateSchema })
  remove(@SignedIn() signedIn: RequestUser): Promise<GithubIntegrationState> {
    return this.settings.remove(signedIn.userId);
  }

  /** Sets the workspace's branch name format, which syncs to every member. */
  @Put('git/settings')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: gitSettingsSchema })
  setSettings(
    @SignedIn() signedIn: RequestUser,
    @Body({ schema: updateGitSettingsSchema }) body: UpdateGitSettings,
  ): Promise<GitSettings> {
    return this.settings.setBranchFormat(signedIn.userId, body);
  }

  /** A team's status automation, or the defaults while nobody has changed it. */
  @Get('teams/:teamId/git-automation')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: gitAutomationSchema })
  automation(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: gitAutomationParamsSchema }) params: GitAutomationParams,
  ): Promise<GitAutomation> {
    return this.settings.automation(signedIn.userId, params.teamId);
  }

  @Put('teams/:teamId/git-automation')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: gitAutomationSchema })
  setAutomation(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: gitAutomationParamsSchema }) params: GitAutomationParams,
    @Body({ schema: gitAutomationSchema }) body: GitAutomation,
  ): Promise<GitAutomation> {
    return this.settings.setAutomation(signedIn.userId, params.teamId, body);
  }
}
