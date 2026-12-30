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
  type AttachmentList,
  attachmentListSchema,
  type Comment,
  type CommentTextBody,
  commentSchema,
  commentTextBodySchema,
  type Deleted,
  type DocumentParams,
  type DuplicateIssueBody,
  deletedSchema,
  documentParamsSchema,
  duplicateIssueBodySchema,
  type GitLinkList,
  gitLinkListSchema,
  type Issue,
  type IssueCommentRefParams,
  type IssueRefParams,
  type IssueReminderBody,
  type IssueWriteQuery,
  issueCommentRefParamsSchema,
  issueRefParamsSchema,
  issueReminderBodySchema,
  issueSchema,
  issueWriteQuerySchema,
  type MarkDuplicateBody,
  type MoveIssueBody,
  markDuplicateBodySchema,
  moveIssueBodySchema,
  type Reminder,
  reminderSchema,
  type Subscription,
  subscriptionSchema,
} from '@thrustq/shared';
import { eq } from 'drizzle-orm';
import type { Response } from 'express';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { issueGitLink } from '../database/schema.js';
import { fingerprint } from '../issue-api/idempotency.js';
import { keyOf } from '../issue-api/issue-api.controller.js';
import { IssueReader, type ResolvedIssue } from '../issue-api/issue-reader.service.js';
import { ResourceController, TokenRead, TokenWrite } from './decorators.js';
import { IssueActions } from './issue-actions.service.js';
import { reachable } from './reach.js';
import { ResourceRows } from './resource-rows.service.js';
import { ResourceWrites, type Write } from './resource-writes.service.js';

/**
 * The rest of what a person does with an issue (#713): delete and restore, archive, duplicate, comment edits,
 * reminders, subscriptions, and reading its files and git links. The other issue routes are in
 * `issue-api.controller.ts`.
 */
@Controller()
@ResourceController()
export class IssueActionsController {
  constructor(
    private readonly reader: IssueReader,
    private readonly rows: ResourceRows,
    private readonly writes: ResourceWrites,
    private readonly actions: IssueActions,
  ) {}

  /** Moves the issue to the trash (`issue.delete`): it can be restored for 30 days. */
  @Delete('issues/:idOrKey')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: deletedSchema })
  async remove(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueRefParamsSchema }) { idOrKey }: IssueRefParams,
    @Query({ schema: issueWriteQuerySchema }) query: IssueWriteQuery,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Deleted> {
    // Found in the trash too, so a retry meets the stored answer.
    const found = await this.find(user, idOrKey, query, { includeDeleted: true });
    const write = { user, workspaceId: found.workspaceId, key: keyOf(header), response };
    await this.writes.change(write, 'issue.delete', { issue_id: found.id });
    return { id: found.id, deleted: true };
  }

  @Post('issues/:idOrKey/restore')
  @TokenWrite()
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ standardSchema: issueSchema })
  async restore(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueRefParamsSchema }) { idOrKey }: IssueRefParams,
    @Query({ schema: issueWriteQuerySchema }) query: IssueWriteQuery,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Issue> {
    const found = await this.find(user, idOrKey, query, { includeDeleted: true });
    const write = { user, workspaceId: found.workspaceId, key: keyOf(header), response };
    await this.writes.change(write, 'issue.restore', { issue_id: found.id });
    return this.reader.issueNow(user.userId, found.id, found.workspaceId);
  }

  @Put('issues/:idOrKey/archive')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: issueSchema })
  archive(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueRefParamsSchema }) { idOrKey }: IssueRefParams,
    @Query({ schema: issueWriteQuerySchema }) query: IssueWriteQuery,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Issue> {
    return this.shelve(user, idOrKey, query, keyOf(header), response, 'issue.archive');
  }

  @Delete('issues/:idOrKey/archive')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: issueSchema })
  unarchive(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueRefParamsSchema }) { idOrKey }: IssueRefParams,
    @Query({ schema: issueWriteQuerySchema }) query: IssueWriteQuery,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Issue> {
    return this.shelve(user, idOrKey, query, keyOf(header), response, 'issue.unarchive');
  }

  /** Moves the issue to another project (`issue.move`): it gets a new key, and the old one still finds it. */
  @Post('issues/:idOrKey/move')
  @TokenWrite()
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ standardSchema: issueSchema })
  async move(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueRefParamsSchema }) { idOrKey }: IssueRefParams,
    @Query({ schema: issueWriteQuerySchema }) query: IssueWriteQuery,
    @Body({ schema: moveIssueBodySchema }) body: MoveIssueBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Issue> {
    const found = await this.find(user, idOrKey, query);
    const write = { user, workspaceId: found.workspaceId, key: keyOf(header), response };
    const project_id = body.project_id.toLowerCase();
    await this.writes.change(write, 'issue.move', { issue_id: found.id, project_id });
    return this.reader.issueNow(user.userId, found.id, found.workspaceId);
  }

  /** Copies the issue, with `with_sub_issues` its sub-issues too. Answers the copy. */
  @Post('issues/:idOrKey/duplicate')
  @TokenWrite()
  @ApiCreatedResponse({ standardSchema: issueSchema })
  async duplicate(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueRefParamsSchema }) { idOrKey }: IssueRefParams,
    @Query({ schema: issueWriteQuerySchema }) query: IssueWriteQuery,
    @Body({ schema: duplicateIssueBodySchema }) body: DuplicateIssueBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Issue> {
    const found = await this.find(user, idOrKey, query);
    const write = { user, workspaceId: found.workspaceId, key: keyOf(header), response };
    return this.actions.duplicate(write, found.id, body);
  }

  /** Marks this issue a duplicate of another: the relation and the Duplicate status in one (`issue.mark_duplicate`). */
  @Put('issues/:idOrKey/duplicate-of')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: issueSchema })
  async duplicateOf(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueRefParamsSchema }) { idOrKey }: IssueRefParams,
    @Query({ schema: issueWriteQuerySchema }) query: IssueWriteQuery,
    @Body({ schema: markDuplicateBodySchema }) body: MarkDuplicateBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Issue> {
    const found = await this.find(user, idOrKey, query);
    const other = await this.reader.locate(user.userId, body.issue, found.workspaceId);
    const write = { user, workspaceId: found.workspaceId, key: keyOf(header), response };
    await this.writes.change(write, 'issue.mark_duplicate', { issue_id: found.id, duplicate_of_id: other.id });
    return this.reader.issueNow(user.userId, found.id, found.workspaceId);
  }

  /** By its author. */
  @Patch('issues/:idOrKey/comments/:commentId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: commentSchema })
  async editComment(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueCommentRefParamsSchema }) { idOrKey, commentId }: IssueCommentRefParams,
    @Query({ schema: issueWriteQuerySchema }) query: IssueWriteQuery,
    @Body({ schema: commentTextBodySchema }) body: CommentTextBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Comment> {
    const found = await this.findComment(user, idOrKey, commentId, query);
    const write = { user, workspaceId: found.workspaceId, key: keyOf(header), response };
    await this.writes.change(write, 'comment.edit', { comment_id: commentId, body: body.body });
    return this.reader.commentNow(user.userId, found.workspaceId, commentId);
  }

  /** By its author. */
  @Delete('issues/:idOrKey/comments/:commentId')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: deletedSchema })
  async deleteComment(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueCommentRefParamsSchema }) { idOrKey, commentId }: IssueCommentRefParams,
    @Query({ schema: issueWriteQuerySchema }) query: IssueWriteQuery,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Deleted> {
    const found = await this.findComment(user, idOrKey, commentId, query);
    const write = { user, workspaceId: found.workspaceId, key: keyOf(header), response };
    await this.writes.change(write, 'comment.delete', { comment_id: commentId });
    return { id: commentId, deleted: true };
  }

  /** Asks for a notification about the issue at `remind_at`, one per person and issue. */
  @Put('issues/:idOrKey/reminder')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: reminderSchema })
  remind(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueRefParamsSchema }) { idOrKey }: IssueRefParams,
    @Query({ schema: issueWriteQuerySchema }) query: IssueWriteQuery,
    @Body({ schema: issueReminderBodySchema }) body: IssueReminderBody,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Reminder> {
    return this.setReminder(user, idOrKey, query, keyOf(header), response, body.remind_at);
  }

  @Delete('issues/:idOrKey/reminder')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: reminderSchema })
  forget(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueRefParamsSchema }) { idOrKey }: IssueRefParams,
    @Query({ schema: issueWriteQuerySchema }) query: IssueWriteQuery,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Reminder> {
    return this.setReminder(user, idOrKey, query, keyOf(header), response, null);
  }

  @Put('issues/:idOrKey/subscription')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: subscriptionSchema })
  subscribe(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueRefParamsSchema }) { idOrKey }: IssueRefParams,
    @Query({ schema: issueWriteQuerySchema }) query: IssueWriteQuery,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Subscription> {
    return this.follow(user, idOrKey, query, keyOf(header), response, true);
  }

  @Delete('issues/:idOrKey/subscription')
  @TokenWrite()
  @ApiOkResponse({ standardSchema: subscriptionSchema })
  unsubscribe(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueRefParamsSchema }) { idOrKey }: IssueRefParams,
    @Query({ schema: issueWriteQuerySchema }) query: IssueWriteQuery,
    @Headers('idempotency-key') header: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Subscription> {
    return this.follow(user, idOrKey, query, keyOf(header), response, false);
  }

  /** The files attached to the issue. Their bytes are at `GET /api/attachments/{id}`. */
  @Get('issues/:idOrKey/attachments')
  @TokenRead()
  @ApiOkResponse({ standardSchema: attachmentListSchema })
  async attachments(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueRefParamsSchema }) { idOrKey }: IssueRefParams,
    @Query({ schema: issueWriteQuerySchema }) query: IssueWriteQuery,
  ): Promise<AttachmentList> {
    const found = await this.find(user, idOrKey, query);
    return this.actions.attachments({ issueId: found.id });
  }

  /** The files attached to a document. */
  @Get('documents/:documentId/attachments')
  @TokenRead()
  @ApiOkResponse({ standardSchema: attachmentListSchema })
  async documentAttachments(
    @SignedIn() user: RequestUser,
    @Param({ schema: documentParamsSchema }) { documentId }: DocumentParams,
  ): Promise<AttachmentList> {
    await this.rows.locate(user, 'document', documentId);
    return this.actions.attachments({ documentId });
  }

  /** The pull requests and commits linked to the issue. */
  @Get('issues/:idOrKey/git-links')
  @TokenRead()
  @ApiOkResponse({ standardSchema: gitLinkListSchema })
  async gitLinks(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueRefParamsSchema }) { idOrKey }: IssueRefParams,
    @Query({ schema: issueWriteQuerySchema }) query: IssueWriteQuery,
  ): Promise<GitLinkList> {
    const found = await this.find(user, idOrKey, query);
    const where = eq(issueGitLink.issueId, found.id);
    return { items: await this.rows.all(user, found.workspaceId, 'issue_git_link', where) };
  }

  private find(
    user: RequestUser,
    reference: string,
    query: IssueWriteQuery,
    options?: { includeDeleted?: boolean },
  ): Promise<ResolvedIssue> {
    return this.reader.locate(user.userId, reference, reachable(user, query.workspace_id), options);
  }

  private async findComment(
    user: RequestUser,
    reference: string,
    commentId: string,
    query: IssueWriteQuery,
  ): Promise<ResolvedIssue> {
    const found = await this.find(user, reference, query);
    if (!(await this.reader.isCommentOf(found.id, commentId))) throw new NotFoundException();
    return found;
  }

  private async shelve(
    user: RequestUser,
    reference: string,
    query: IssueWriteQuery,
    key: string | undefined,
    response: Response,
    name: 'issue.archive' | 'issue.unarchive',
  ): Promise<Issue> {
    const found = await this.find(user, reference, query);
    const write: Write = { user, workspaceId: found.workspaceId, key, response };
    await this.writes.change(write, name, { issue_id: found.id });
    return this.reader.issueNow(user.userId, found.id, found.workspaceId);
  }

  private async setReminder(
    user: RequestUser,
    reference: string,
    query: IssueWriteQuery,
    key: string | undefined,
    response: Response,
    remindAt: string | null,
  ): Promise<Reminder> {
    const found = await this.find(user, reference, query);
    const write: Write = { user, workspaceId: found.workspaceId, key, response };
    await this.writes.run(write, fingerprint(['issue.set_reminder', found.id], { remindAt }), () => [
      { name: 'issue.set_reminder', args: { issue_id: found.id, remind_at: remindAt } },
    ]);
    return { issue_id: found.id, remind_at: remindAt };
  }

  private async follow(
    user: RequestUser,
    reference: string,
    query: IssueWriteQuery,
    key: string | undefined,
    response: Response,
    subscribed: boolean,
  ): Promise<Subscription> {
    const found = await this.find(user, reference, query);
    const write: Write = { user, workspaceId: found.workspaceId, key, response };
    await this.writes.change(write, subscribed ? 'issue.subscribe' : 'issue.unsubscribe', { issue_id: found.id });
    return { issue_id: found.id, subscribed };
  }
}
