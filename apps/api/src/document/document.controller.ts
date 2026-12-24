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
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { DocumentReader } from './document-reader.service.js';

/** The history and the trash of documents (#710), for the web app. Session only, no API token. */
@Controller()
@ApiUnauthorizedResponse({ description: 'Not signed in' })
@ApiNotFoundResponse({ description: 'Not found, or not something the caller may see: both answer alike' })
export class DocumentController {
  constructor(private readonly reader: DocumentReader) {}

  /** The versions of a document, the newest first, without their text. */
  @Get('documents/:documentId/versions')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: documentVersionsSchema })
  versions(
    @SignedIn() user: RequestUser,
    @Param({ schema: documentParamsSchema }) params: DocumentParams,
  ): Promise<DocumentVersions> {
    return this.reader.versions(user.userId, params.documentId);
  }

  /** One version, with its text. */
  @Get('documents/:documentId/versions/:versionId')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: documentVersionContentSchema })
  version(
    @SignedIn() user: RequestUser,
    @Param({ schema: documentVersionParamsSchema }) params: DocumentVersionParams,
  ): Promise<DocumentVersionContent> {
    return this.reader.version(user.userId, params.documentId, params.versionId);
  }

  /** The deleted documents the caller can still restore, the last deleted first. */
  @Get('workspaces/:workspaceId/documents/trash')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: documentTrashSchema })
  trash(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) params: WorkspaceParams,
  ): Promise<DocumentTrash> {
    return this.reader.trash(user.userId, params.workspaceId);
  }
}
