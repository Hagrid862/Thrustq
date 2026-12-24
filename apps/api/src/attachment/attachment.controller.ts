import { Controller, Delete, Get, Header, Headers, Param, Post, Query, Req, Res } from '@nestjs/common';
import {
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
  ApiServiceUnavailableResponse,
} from '@nestjs/swagger';
import {
  ATTACHMENT_NAME_HEADER,
  type Attachment,
  type AttachmentListQuery,
  type AttachmentParams,
  attachmentListQuerySchema,
  attachmentParamsSchema,
  attachmentSchema,
  type DocumentAttachmentParams,
  documentAttachmentParamsSchema,
  type IssueAttachmentParams,
  isAttachmentImage,
  issueAttachmentParamsSchema,
  type WorkspaceAttachmentParams,
  type WorkspaceFilePage,
  workspaceAttachmentParamsSchema,
  workspaceFilePageSchema,
} from '@thrustq/shared';
import type { Request, Response } from 'express';
import { AllowApiToken, SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { API_WRITE_LIMIT } from '../issue-api/issue-writer.service.js';
import { RateLimiter } from '../rate-limit/rate-limiter.js';
import { assertReaches } from '../resource-api/reach.js';
import { type Admit, AttachmentService } from './attachment.service.js';
import { DownloadGate } from './download-gate.js';
import { contentDisposition } from './read-file.js';

const binary = { schema: { type: 'string', format: 'binary' } } as const;
const FILE_BODY = 'The file’s bytes as the body, `application/octet-stream`, 10 MB at most';
const NAME = {
  name: ATTACHMENT_NAME_HEADER,
  description: 'The file’s name, percent-encoded',
  required: false,
} as const;

/** What a browser may do with a served file, whatever it holds: show nothing but itself, run nothing. */
const FILE_POLICY = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox";

/** Attached files (#701): for a browser session, and for API tokens (#713), which read with `read`. */
@Controller()
export class AttachmentController {
  constructor(
    private readonly attachments: AttachmentService,
    private readonly downloads: DownloadGate,
    private readonly limiter: RateLimiter,
  ) {}

  /** Adds a file to an issue, for its description or a comment. */
  @Post('issues/:issueId/attachments')
  @AllowApiToken('read_write')
  @Header('Cache-Control', 'no-store')
  @ApiConsumes('application/octet-stream')
  @ApiBody({ description: FILE_BODY, ...binary })
  @ApiHeader(NAME)
  @ApiCreatedResponse({ standardSchema: attachmentSchema })
  @ApiNotFoundResponse({ description: 'No such issue, or the person may not see it' })
  @ApiConflictResponse({ description: 'The project is archived' })
  @ApiServiceUnavailableResponse({ description: 'Too many uploads at once. `Retry-After` says when.' })
  addToIssue(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: issueAttachmentParamsSchema }) params: IssueAttachmentParams,
    @Headers(ATTACHMENT_NAME_HEADER) name: string | undefined,
    @Req() request: Request,
  ): Promise<Attachment> {
    return this.attachments.upload(signedIn.userId, params, name, request, this.writing(signedIn));
  }

  /** Adds a file to a document, for its content or a comment. */
  @Post('documents/:documentId/attachments')
  @AllowApiToken('read_write')
  @Header('Cache-Control', 'no-store')
  @ApiConsumes('application/octet-stream')
  @ApiBody({ description: FILE_BODY, ...binary })
  @ApiHeader(NAME)
  @ApiCreatedResponse({ standardSchema: attachmentSchema })
  @ApiNotFoundResponse({ description: 'No such document, or the person may not see it' })
  @ApiConflictResponse({ description: 'The project is archived' })
  @ApiServiceUnavailableResponse({ description: 'Too many uploads at once. `Retry-After` says when.' })
  addToDocument(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: documentAttachmentParamsSchema }) params: DocumentAttachmentParams,
    @Headers(ATTACHMENT_NAME_HEADER) name: string | undefined,
    @Req() request: Request,
  ): Promise<Attachment> {
    return this.attachments.upload(signedIn.userId, params, name, request, this.writing(signedIn));
  }

  /**
   * Adds a file for an issue that isn't made yet. Only its uploader sees it until an issue of theirs whose
   * description links to it is created; one that no issue takes is removed after a week.
   */
  @Post('workspaces/:workspaceId/attachments')
  @AllowApiToken('read_write')
  @Header('Cache-Control', 'no-store')
  @ApiConsumes('application/octet-stream')
  @ApiBody({ description: FILE_BODY, ...binary })
  @ApiHeader(NAME)
  @ApiCreatedResponse({ standardSchema: attachmentSchema })
  @ApiNotFoundResponse({ description: 'No such workspace, or the person is not a current member of it' })
  @ApiServiceUnavailableResponse({ description: 'Too many uploads at once. `Retry-After` says when.' })
  addToWorkspace(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: workspaceAttachmentParamsSchema }) params: WorkspaceAttachmentParams,
    @Headers(ATTACHMENT_NAME_HEADER) name: string | undefined,
    @Req() request: Request,
  ): Promise<Attachment> {
    return this.attachments.upload(signedIn.userId, params, name, request, this.writing(signedIn));
  }

  /** The workspace's files, for an owner: what takes up the room, and what no text links to any more. */
  @Get('workspaces/:workspaceId/attachments')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: workspaceFilePageSchema })
  @ApiForbiddenResponse({ description: 'Only an owner may list the files' })
  @ApiNotFoundResponse({ description: 'No such workspace, or the person is not a current member of it' })
  list(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: workspaceAttachmentParamsSchema }) params: WorkspaceAttachmentParams,
    @Query({ schema: attachmentListQuerySchema }) query: AttachmentListQuery,
  ): Promise<WorkspaceFilePage> {
    return this.attachments.list(signedIn.userId, params.workspaceId, query);
  }

  /**
   * A file's bytes, for who may see its issue, checked on every request: a browser may keep it but has to ask again.
   * An image of a known type is shown; every other file is a download of `application/octet-stream`.
   */
  @Get('attachments/:attachmentId')
  @AllowApiToken('read')
  @ApiProduces('image/*', 'application/octet-stream')
  @ApiOkResponse({ description: 'The file', content: { 'application/octet-stream': binary } })
  @ApiNotFoundResponse({ description: 'No such file, or the person may not see it' })
  @ApiServiceUnavailableResponse({ description: 'Too many downloads at once. `Retry-After` says when.' })
  async read(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: attachmentParamsSchema }) params: AttachmentParams,
    @Headers('if-none-match') known: string | undefined,
    @Res() response: Response,
  ): Promise<void> {
    const row = await this.attachments.find(signedIn.userId, params.attachmentId, (workspaceId) =>
      Promise.resolve(assertReaches(signedIn, workspaceId)),
    );
    // A file never changes under its id, so the id is its tag.
    const tag = `"${row.id}"`;
    const unchanged = known === tag;
    // A file's bytes are all in memory until they are sent, so only so many go out at once.
    if (!unchanged && !(await this.downloads.hold(signedIn.userId, response))) return;
    const data = unchanged ? null : await this.attachments.bytes(row);
    response.setHeader('ETag', tag);
    response.setHeader('Cache-Control', 'private, no-cache');
    response.setHeader('Content-Security-Policy', FILE_POLICY);
    if (!data) {
      response.status(304).end();
      return;
    }
    response.setHeader('Content-Type', row.contentType);
    response.setHeader('Content-Disposition', contentDisposition(row.name, isAttachmentImage(row.contentType)));
    response.end(data);
  }

  /** Deletes a file. The text that links to it stays; its link stops working. */
  @Delete('attachments/:attachmentId')
  @AllowApiToken('read_write')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: attachmentSchema, description: 'The file that is gone' })
  @ApiForbiddenResponse({ description: 'The person neither added the file nor is an owner or admin' })
  @ApiNotFoundResponse({ description: 'No such file, or the person may not see it' })
  @ApiConflictResponse({ description: 'The project is archived' })
  async remove(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: attachmentParamsSchema }) params: AttachmentParams,
  ): Promise<Attachment> {
    // Counted here: the service checks the workspace inside its transaction, where nothing else should wait.
    await this.countWrite(signedIn);
    return this.attachments.remove(signedIn.userId, params.attachmentId, (workspaceId) =>
      Promise.resolve(assertReaches(signedIn, workspaceId)),
    );
  }

  /** A token writes within its workspace, and at the rate its other writes have. */
  private writing(user: RequestUser): Admit {
    return async (workspaceId) => {
      assertReaches(user, workspaceId);
      await this.countWrite(user);
    };
  }

  private async countWrite(user: RequestUser): Promise<void> {
    if (user.credential?.kind === 'api_token') await this.limiter.enforce(API_WRITE_LIMIT, user.credential.id);
  }
}
