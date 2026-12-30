import { Controller, Get, Header, Param } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import {
  type DocumentParams,
  type DocumentTrash,
  type DocumentVersionContent,
  type DocumentVersionParams,
  type DocumentVersions,
  documentParamsSchema,
  documentTrashSchema,
  documentVersionContentSchema,
  documentVersionParamsSchema,
  documentVersionsSchema,
  type WorkspaceParams,
  workspaceParamsSchema,
} from '@thrustq/shared';
import { eq } from 'drizzle-orm';
import { AllowApiToken, SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { Database } from '../database/database.js';
import { document } from '../database/schema.js';
import { assertReaches } from '../resource-api/reach.js';
import { DocumentReader } from './document-reader.service.js';

/** The history and the trash of documents (#710): for the web app, and for API tokens (#713). */
@Controller()
@ApiUnauthorizedResponse({ description: 'Not signed in' })
@ApiNotFoundResponse({ description: 'Not found, or not something the caller may see: both answer alike' })
export class DocumentController {
  constructor(
    private readonly reader: DocumentReader,
    private readonly database: Database,
  ) {}

  /** The versions of a document, the newest first, without their text. */
  @Get('documents/:documentId/versions')
  @AllowApiToken('read')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: documentVersionsSchema })
  async versions(
    @SignedIn() user: RequestUser,
    @Param({ schema: documentParamsSchema }) params: DocumentParams,
  ): Promise<DocumentVersions> {
    await this.assertReachesDocument(user, params.documentId);
    return this.reader.versions(user.userId, params.documentId);
  }

  /** One version, with its text. */
  @Get('documents/:documentId/versions/:versionId')
  @AllowApiToken('read')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: documentVersionContentSchema })
  async version(
    @SignedIn() user: RequestUser,
    @Param({ schema: documentVersionParamsSchema }) params: DocumentVersionParams,
  ): Promise<DocumentVersionContent> {
    await this.assertReachesDocument(user, params.documentId);
    return this.reader.version(user.userId, params.documentId, params.versionId);
  }

  /** The deleted documents the caller can still restore, the last deleted first. */
  @Get('workspaces/:workspaceId/documents/trash')
  @AllowApiToken('read')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: documentTrashSchema })
  async trash(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) params: WorkspaceParams,
  ): Promise<DocumentTrash> {
    assertReaches(user, params.workspaceId);
    return this.reader.trash(user.userId, params.workspaceId);
  }

  /** A token reaches the documents of its own workspace only: any other answers as one that isn't there. */
  private async assertReachesDocument(user: RequestUser, documentId: string): Promise<void> {
    const [found] = await this.database.db
      .select({ workspaceId: document.workspaceId })
      .from(document)
      .where(eq(document.id, documentId));
    if (found) assertReaches(user, found.workspaceId);
  }
}
