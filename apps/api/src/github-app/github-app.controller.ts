import { Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type ActingWorkspaceQuery,
  actingWorkspaceQuerySchema,
  type CreateGithubManifest,
  type CreateGithubSync,
  createGithubManifestSchema,
  createGithubSyncSchema,
  type GithubApp,
  type GithubAppState,
  type GithubCode,
  type GithubInstallations,
  type GithubManifest,
  type GithubSync,
  type GithubSyncParams,
  githubAppSchema,
  githubAppStateSchema,
  githubCodeSchema,
  githubInstallationsSchema,
  githubManifestSchema,
  githubSyncParamsSchema,
  githubSyncSchema,
  type UpdateGithubApp,
  updateGithubAppSchema,
} from '@thrustq/shared';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { GithubAppService } from './github-app.service.js';
import { GithubAppEnabled } from './github-app-enabled.guard.js';

/** The GitHub App of a workspace the signed-in person owns. Browser session only. */
@Controller('integrations/github-app')
@UseGuards(GithubAppEnabled)
@ApiUnauthorizedResponse({ description: 'Not signed in' })
@ApiForbiddenResponse({ description: 'The person is a member, not an owner (D3), or the request used an API token' })
@ApiNotFoundResponse({ description: 'No such workspace for this person, or no such app, sync or repository' })
export class GithubAppController {
  constructor(private readonly app: GithubAppService) {}

  /** The app and the syncs, or `null`. Never a key or a secret. */
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: githubAppStateSchema })
  get(
    @SignedIn() signedIn: RequestUser,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
  ): Promise<GithubAppState> {
    return this.app.get(signedIn.userId, query.workspace_id);
  }

  /** What the browser posts to GitHub to register the app. */
  @Post('manifest')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: githubManifestSchema })
  @ApiConflictResponse({ description: 'An app is already connected' })
  manifest(
    @SignedIn() signedIn: RequestUser,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
    @Body({ schema: createGithubManifestSchema }) body: CreateGithubManifest,
  ): Promise<GithubManifest> {
    return this.app.manifest(signedIn.userId, query.workspace_id, body);
  }

  /** Back from GitHub with the code of the app just registered. */
  @Post('conversion')
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: githubAppSchema })
  @ApiConflictResponse({ description: 'An app is already connected' })
  convert(
    @SignedIn() signedIn: RequestUser,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
    @Body({ schema: githubCodeSchema }) body: GithubCode,
  ): Promise<GithubApp> {
    return this.app.convert(signedIn.userId, query.workspace_id, body);
  }

  @Patch()
  @ApiOkResponse({ standardSchema: githubAppSchema })
  update(
    @SignedIn() signedIn: RequestUser,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
    @Body({ schema: updateGithubAppSchema }) body: UpdateGithubApp,
  ): Promise<GithubApp> {
    return this.app.update(signedIn.userId, query.workspace_id, body);
  }

  @Post('take-over')
  @HttpCode(200)
  @ApiOkResponse({ standardSchema: githubAppSchema })
  takeOver(
    @SignedIn() signedIn: RequestUser,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
  ): Promise<GithubApp> {
    return this.app.takeOver(signedIn.userId, query.workspace_id);
  }

  @Delete()
  @ApiOkResponse({ standardSchema: githubAppStateSchema })
  remove(
    @SignedIn() signedIn: RequestUser,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
  ): Promise<GithubAppState> {
    return this.app.remove(signedIn.userId, query.workspace_id);
  }

  @Get('installations')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: githubInstallationsSchema })
  @ApiConflictResponse({ description: 'GitHub did not answer, or the app is paused' })
  installations(
    @SignedIn() signedIn: RequestUser,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
  ): Promise<GithubInstallations> {
    return this.app.installations(signedIn.userId, query.workspace_id);
  }

  @Post('syncs')
  @ApiCreatedResponse({ standardSchema: githubSyncSchema })
  @ApiConflictResponse({ description: 'Already synced, a private project syncing both ways, or a public repository' })
  createSync(
    @SignedIn() signedIn: RequestUser,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
    @Body({ schema: createGithubSyncSchema }) body: CreateGithubSync,
  ): Promise<GithubSync> {
    return this.app.createSync(signedIn.userId, query.workspace_id, body);
  }

  @Post('syncs/:syncId/resume')
  @HttpCode(200)
  @ApiOkResponse({ standardSchema: githubSyncSchema })
  resumeSync(
    @SignedIn() signedIn: RequestUser,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
    @Param({ schema: githubSyncParamsSchema }) params: GithubSyncParams,
  ): Promise<GithubSync> {
    return this.app.resumeSync(signedIn.userId, query.workspace_id, params.syncId);
  }

  @Delete('syncs/:syncId')
  @ApiOkResponse({ standardSchema: githubAppStateSchema })
  removeSync(
    @SignedIn() signedIn: RequestUser,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
    @Param({ schema: githubSyncParamsSchema }) params: GithubSyncParams,
  ): Promise<GithubAppState> {
    return this.app.removeSync(signedIn.userId, query.workspace_id, params.syncId);
  }
}
