import { Body, Controller, Get, Header, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { type ActingWorkspaceQuery, actingWorkspaceQuerySchema } from '@thrustq/shared';
import {
  type CreateDataImport,
  createDataImportSchema,
  type DataImport,
  type DataImportList,
  type DataImportParams,
  dataImportListSchema,
  dataImportParamsSchema,
  dataImportSchema,
  type ScanDataImport,
  type StartDataImport,
  scanDataImportSchema,
  startDataImportSchema,
} from '@thrustq/shared/data-import';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { DataImports } from './import.service.js';

/** The import of issues from GitHub and Linear. Owners only; browser session only; online only. */
@Controller('imports')
@ApiUnauthorizedResponse({ description: 'Not signed in' })
@ApiForbiddenResponse({
  description: 'The person is a member, not an owner, or did not make the import, or the request used an API token',
})
@ApiNotFoundResponse({ description: 'No such workspace, import, repository, team or project for this person' })
export class DataImportController {
  constructor(private readonly imports: DataImports) {}

  /** The newest imports of the workspace. */
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: dataImportListSchema })
  list(
    @SignedIn() signedIn: RequestUser,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
  ): Promise<DataImportList> {
    return this.imports.list(signedIn.userId, query.workspace_id);
  }

  /** Checks the token and answers the repositories or teams it can read. The token is never sent back. */
  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: dataImportSchema })
  create(
    @SignedIn() signedIn: RequestUser,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
    @Body({ schema: createDataImportSchema }) body: CreateDataImport,
  ): Promise<DataImport> {
    return this.imports.create(signedIn.userId, body, query.workspace_id);
  }

  /** One import: its step, preview, progress and report. */
  @Get(':importId')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: dataImportSchema })
  get(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: dataImportParamsSchema }) params: DataImportParams,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
  ): Promise<DataImport> {
    return this.imports.get(signedIn.userId, params.importId, query.workspace_id);
  }

  /** Reads the repository or team picked, in the background, for the preview. */
  @Post(':importId/scan')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: dataImportSchema })
  @ApiConflictResponse({ description: 'Not at this step, the token is gone, or another import is running' })
  scan(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: dataImportParamsSchema }) params: DataImportParams,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
    @Body({ schema: scanDataImportSchema }) body: ScanDataImport,
  ): Promise<DataImport> {
    return this.imports.scan(signedIn.userId, params.importId, body.containerId, query.workspace_id);
  }

  /** Makes the issues with this mapping, in the background. */
  @Post(':importId/start')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: dataImportSchema })
  @ApiConflictResponse({ description: 'Not at this step, the token is gone, or another import is running' })
  start(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: dataImportParamsSchema }) params: DataImportParams,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
    @Body({ schema: startDataImportSchema }) body: StartDataImport,
  ): Promise<DataImport> {
    return this.imports.start(signedIn.userId, params.importId, body, query.workspace_id);
  }

  /** Stops the import and drops the token. */
  @Post(':importId/cancel')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: dataImportSchema })
  cancel(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: dataImportParamsSchema }) params: DataImportParams,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
  ): Promise<DataImport> {
    return this.imports.cancel(signedIn.userId, params.importId, query.workspace_id);
  }
}
