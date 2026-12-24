import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import {
  type CommentTextBody,
  type CreateDocumentBody,
  type CreateDocumentCommentBody,
  commentTextBodySchema,
  createDocumentBodySchema,
  createDocumentCommentBodySchema,
  type Deleted,
  type DocumentComment,
  type DocumentCommentPage,
  type DocumentCommentParams,
  type DocumentCommentReactionParams,
  type DocumentListQuery,
  type DocumentPage,
  type DocumentParams,
  type DocumentReactionParams,
  type DocumentRow,
  deletedSchema,
  documentCommentPageSchema,
  documentCommentParamsSchema,
  documentCommentReactionParamsSchema,
  documentCommentSchema,
  documentListQuerySchema,
  documentPageSchema,
  documentParamsSchema,
  documentReactionParamsSchema,
  documentSchema,
  type MoveDocumentBody,
  moveDocumentBodySchema,
  type ResourcePageQuery,
  resourcePageQuerySchema,
  type UpdateDocumentBody,
  updateDocumentBodySchema,
  type WorkspaceParams,
  workspaceParamsSchema,
} from '@thrustq/shared';
import { and, eq } from 'drizzle-orm';
import type { Response } from 'express';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { Database } from '../database/database.js';
import { document, documentComment } from '../database/schema.js';
import { fingerprint } from '../issue-api/idempotency.js';
import { keyOf } from '../issue-api/issue-api.controller.js';
import type { Step } from '../issue-api/issue-writer.service.js';
import { ResourceController, TokenRead, TokenWrite } from './decorators.js';
import { ResourceRows } from './resource-rows.service.js';
import { ResourceWrites } from './resource-writes.service.js';

/**
 * Documents and their comments (#710, #713): of the workspace, a team or a project, for whoever sees that place. The
 * history and the trash are in `document.controller.ts`.
 */
@Controller()
@ResourceController()
export class DocumentApiController {
  constructor(
    private readonly rows: ResourceRows,
    private readonly writes: ResourceWrites,
    private readonly database: Database,
  ) {}

  /** The documents the caller sees, oldest first, without their text. */
  @Get('workspaces/:workspaceId/documents')
  @TokenRead()
  @ApiOkResponse({ standardSchema: documentPageSchema })
  async list(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) { workspaceId }: WorkspaceParams,
    @Query({ schema: documentListQuerySchema }) { team_id, project_id, parent_id, ...paging }: DocumentListQuery,
  ): Promise<DocumentPage> {
    const where = and(
      team_id === undefined ? undefined : eq(document.teamId, team_id),
      project_id === undefined ? undefined : eq(document.projectId, project_id),
      parent_id === undefined ? undefined : eq(document.parentId, parent_id),
    );
    const page = await this.rows.page(user, workspaceId, 'document', { ...paging, where });
    return { ...page, items: page.items.map(({ content: _content, ...summary }) => summary) };
  }

  @Post('workspaces/:workspaceId/documents')
  @TokenWrite()
  @ApiCreatedResponse({ standardSchema: documentSchema })
  async create(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) { workspaceId }: WorkspaceParams,
    @Body({ schema: createDocumentBodySchema }) body: CreateDocumentBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<DocumentRow> {
    const write = { user, workspaceId, key: keyOf(header), response };
    const made = await this.writes.create(write, 'document.create', body);
    return this.rows.one(user, workspaceId, 'document', made);
  }

  /** A document with its text and `content_version`. */
  @Get('documents/:documentId')
  @TokenRead()
  @ApiOkResponse({ standardSchema: documentSchema })
  async get(
    @SignedIn() user: RequestUser,
    @Param({ schema: documentParamsSchema }) { documentId }: DocumentParams,
  ): Promise<DocumentRow> {
    const workspaceId = await this.rows.locate(user, 'document', documentId);
    return this.rows.one(user, workspaceId, 'document', documentId);
  }

  /**
   * Changes the title, the text (against `content_version`: a change made since is a `409`) and the icon. The text goes
   * first, so a conflict changes nothing.
   */
  @Patch('documents/:documentId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: documentSchema })
  async update(
    @SignedIn() user: RequestUser,
    @Param({ schema: documentParamsSchema }) { documentId }: DocumentParams,
    @Body({ schema: updateDocumentBodySchema }) body: UpdateDocumentBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<DocumentRow> {
    const workspaceId = await this.rows.locate(user, 'document', documentId);
    const write = { user, workspaceId, key: keyOf(header), response };
    const target = { document_id: documentId };
    await this.writes.run(write, fingerprint(['document.update', documentId], body), async () => {
      const steps: Step[] = [];
      if (body.content !== undefined) {
        const args = { ...target, content: body.content, base_version: body.content_version };
        steps.push({ name: 'document.set_content', args });
      }
      if (body.title !== undefined) {
        const current = await this.rows.one(user, workspaceId, 'document', documentId);
        const args = { ...target, title: body.title, base_title: current.title };
        steps.push({ name: 'document.set_title', args });
      }
      if (body.icon !== undefined || body.color !== undefined) {
        const args = { ...target, icon: body.icon, color: body.color };
        steps.push({ name: 'document.set_appearance', args });
      }
      return steps;
    });
    return this.rows.one(user, workspaceId, 'document', documentId);
  }

  /** Moves the document, with everything under it, to another place or parent. */
  @Put('documents/:documentId/location')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: documentSchema })
  async move(
    @SignedIn() user: RequestUser,
    @Param({ schema: documentParamsSchema }) { documentId }: DocumentParams,
    @Body({ schema: moveDocumentBodySchema }) body: MoveDocumentBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<DocumentRow> {
    const workspaceId = await this.rows.locate(user, 'document', documentId);
    const write = { user, workspaceId, key: keyOf(header), response };
    await this.writes.change(write, 'document.move', { document_id: documentId, ...body });
    return this.rows.one(user, workspaceId, 'document', documentId);
  }

  /** To the trash, with everything under it. */
  @Delete('documents/:documentId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: deletedSchema })
  remove(
    @SignedIn() user: RequestUser,
    @Param({ schema: documentParamsSchema }) { documentId }: DocumentParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Deleted> {
    const write = { user, key: keyOf(header), response };
    return this.writes.remove(write, 'document', documentId, 'document.delete', { document_id: documentId });
  }

  /** Takes a document out of the trash. */
  @Post('documents/:documentId/restore')
  @TokenWrite()
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ standardSchema: documentSchema })
  async restore(
    @SignedIn() user: RequestUser,
    @Param({ schema: documentParamsSchema }) { documentId }: DocumentParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<DocumentRow> {
    // A document in the trash is not one `locate` finds. The workspace is only where to send the mutation, which
    // decides what the caller may restore and answers 404 for everything else.
    const [row] = await this.database.db
      .select({ workspaceId: document.workspaceId })
      .from(document)
      .where(eq(document.id, documentId));
    if (!row) throw new NotFoundException();
    const write = { user, workspaceId: row.workspaceId, key: keyOf(header), response };
    await this.writes.change(write, 'document.restore', { document_id: documentId });
    return this.rows.one(user, row.workspaceId, 'document', documentId);
  }

  /** Adds the caller’s emoji to the document. Fine to repeat. */
  @Put('documents/:documentId/reactions/:emoji')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: documentSchema })
  addReaction(
    @SignedIn() user: RequestUser,
    @Param({ schema: documentReactionParamsSchema }) params: DocumentReactionParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<DocumentRow> {
    return this.react(user, params, keyOf(header), response, true);
  }

  @Delete('documents/:documentId/reactions/:emoji')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: documentSchema })
  removeReaction(
    @SignedIn() user: RequestUser,
    @Param({ schema: documentReactionParamsSchema }) params: DocumentReactionParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<DocumentRow> {
    return this.react(user, params, keyOf(header), response, false);
  }

  /** The comments of a document, oldest first. */
  @Get('documents/:documentId/comments')
  @TokenRead()
  @ApiOkResponse({ standardSchema: documentCommentPageSchema })
  async comments(
    @SignedIn() user: RequestUser,
    @Param({ schema: documentParamsSchema }) { documentId }: DocumentParams,
    @Query({ schema: resourcePageQuerySchema }) query: ResourcePageQuery,
  ): Promise<DocumentCommentPage> {
    const workspaceId = await this.rows.locate(user, 'document', documentId);
    const where = eq(documentComment.documentId, documentId);
    return this.rows.page(user, workspaceId, 'document_comment', { ...query, where });
  }

  /** `parent_id`, the first comment of a thread, makes it a reply. */
  @Post('documents/:documentId/comments')
  @TokenWrite()
  @ApiCreatedResponse({ standardSchema: documentCommentSchema })
  async comment(
    @SignedIn() user: RequestUser,
    @Param({ schema: documentParamsSchema }) { documentId }: DocumentParams,
    @Body({ schema: createDocumentCommentBodySchema }) body: CreateDocumentCommentBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<DocumentComment> {
    const workspaceId = await this.rows.locate(user, 'document', documentId);
    const write = { user, workspaceId, key: keyOf(header), response };
    const made = await this.writes.create(write, 'document_comment.create', { document_id: documentId, ...body });
    return this.rows.one(user, workspaceId, 'document_comment', made);
  }

  /** By its author. */
  @Patch('document-comments/:commentId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: documentCommentSchema })
  editComment(
    @SignedIn() user: RequestUser,
    @Param({ schema: documentCommentParamsSchema }) { commentId }: DocumentCommentParams,
    @Body({ schema: commentTextBodySchema }) body: CommentTextBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<DocumentComment> {
    const args = { document_comment_id: commentId, ...body };
    return this.changeComment(user, commentId, keyOf(header), response, 'document_comment.edit', args);
  }

  @Delete('document-comments/:commentId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: deletedSchema })
  deleteComment(
    @SignedIn() user: RequestUser,
    @Param({ schema: documentCommentParamsSchema }) { commentId }: DocumentCommentParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Deleted> {
    const write = { user, key: keyOf(header), response };
    const args = { document_comment_id: commentId };
    return this.writes.remove(write, 'document_comment', commentId, 'document_comment.delete', args);
  }

  /** Resolves a thread, named by its first comment. */
  @Put('document-comments/:commentId/resolution')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: documentCommentSchema })
  resolve(
    @SignedIn() user: RequestUser,
    @Param({ schema: documentCommentParamsSchema }) { commentId }: DocumentCommentParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<DocumentComment> {
    const args = { document_comment_id: commentId, resolved: true };
    return this.changeComment(user, commentId, keyOf(header), response, 'document_comment.set_resolved', args);
  }

  @Delete('document-comments/:commentId/resolution')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: documentCommentSchema })
  reopen(
    @SignedIn() user: RequestUser,
    @Param({ schema: documentCommentParamsSchema }) { commentId }: DocumentCommentParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<DocumentComment> {
    const args = { document_comment_id: commentId, resolved: false };
    return this.changeComment(user, commentId, keyOf(header), response, 'document_comment.set_resolved', args);
  }

  @Put('document-comments/:commentId/reactions/:emoji')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: documentCommentSchema })
  addCommentReaction(
    @SignedIn() user: RequestUser,
    @Param({ schema: documentCommentReactionParamsSchema }) { commentId, emoji }: DocumentCommentReactionParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<DocumentComment> {
    const args = { document_comment_id: commentId, emoji, reacted: true };
    return this.changeComment(user, commentId, keyOf(header), response, 'document_comment.react', args);
  }

  @Delete('document-comments/:commentId/reactions/:emoji')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: documentCommentSchema })
  removeCommentReaction(
    @SignedIn() user: RequestUser,
    @Param({ schema: documentCommentReactionParamsSchema }) { commentId, emoji }: DocumentCommentReactionParams,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<DocumentComment> {
    const args = { document_comment_id: commentId, emoji, reacted: false };
    return this.changeComment(user, commentId, keyOf(header), response, 'document_comment.react', args);
  }

  private async changeComment(
    user: RequestUser,
    commentId: string,
    key: string | undefined,
    response: Response,
    name: 'document_comment.edit' | 'document_comment.set_resolved' | 'document_comment.react',
    args: Record<string, unknown>,
  ): Promise<DocumentComment> {
    const workspaceId = await this.rows.locate(user, 'document_comment', commentId);
    await this.writes.change({ user, workspaceId, key, response }, name, args);
    return this.rows.one(user, workspaceId, 'document_comment', commentId);
  }

  private async react(
    user: RequestUser,
    { documentId, emoji }: DocumentReactionParams,
    key: string | undefined,
    response: Response,
    reacted: boolean,
  ): Promise<DocumentRow> {
    const workspaceId = await this.rows.locate(user, 'document', documentId);
    const args = { document_id: documentId, emoji, reacted };
    await this.writes.change({ user, workspaceId, key, response }, 'document.react', args);
    return this.rows.one(user, workspaceId, 'document', documentId);
  }
}
