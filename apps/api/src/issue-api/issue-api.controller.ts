import {
  applyDecorators,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import {
  type ActivityPage,
  type AddIssueLabelBody,
  type AddIssueRelationBody,
  activityPageSchema,
  addIssueLabelBodySchema,
  addIssueRelationBodySchema,
  type Comment,
  type CommentPage,
  type CreateCommentBody,
  type CreateIssueBody,
  type CreateLabelBody,
  type CreateTeamStatusBody,
  commentPageSchema,
  commentSchema,
  createCommentBodySchema,
  createIssueBodySchema,
  createLabelBodySchema,
  createTeamStatusBodySchema,
  IDEMPOTENCY_KEY_MAX_LENGTH,
  type Issue,
  type IssueCommentParams,
  type IssueDetail,
  type IssueGetQuery,
  type IssueLabelParams,
  type IssueListQuery,
  type IssuePage,
  type IssuePageQuery,
  type IssueReactionParams,
  type IssueReactionQuery,
  type IssueRefParams,
  type IssueRelationParams,
  type IssueWriteQuery,
  issueCommentParamsSchema,
  issueDetailSchema,
  issueGetQuerySchema,
  issueLabelParamsSchema,
  issueListQuerySchema,
  issuePageQuerySchema,
  issuePageSchema,
  issueReactionParamsSchema,
  issueReactionQuerySchema,
  issueRefParamsSchema,
  issueRelationParamsSchema,
  issueSchema,
  issueWriteQuerySchema,
  type LabelRef,
  labelRefSchema,
  type ReactionList,
  reactionListSchema,
  type TeamStatusRef,
  teamStatusRefSchema,
  type UpdateIssueBody,
  updateIssueBodySchema,
  type WorkspaceParams,
  type WorkspaceTeamParams,
  workspaceParamsSchema,
  workspaceTeamParamsSchema,
} from '@thrustq/shared';
import type { Response } from 'express';
import { AllowApiToken, SignedIn } from '../actor/actor.guard.js';
import { type RequestUser, scopedWorkspace } from '../actor/actor-resolver.js';
import { REPLAYED_HEADER, ValidationException } from '../common/errors.js';
import { isIdempotencyKey } from './idempotency.js';
import { IssueReader } from './issue-reader.service.js';
import { IssueWriter, type Written } from './issue-writer.service.js';

const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';

/** The key of a write, or undefined for none. A key that is empty, too long or not printable ASCII is a 400. */
export function keyOf(header: string | undefined): string | undefined {
  if (header === undefined) return undefined;
  if (!isIdempotencyKey(header)) {
    throw new ValidationException([
      {
        path: [IDEMPOTENCY_KEY_HEADER],
        message: `Must be 1 to ${IDEMPOTENCY_KEY_MAX_LENGTH} printable characters`,
      },
    ]);
  }
  return header;
}

export const idempotencyHeader = applyDecorators(
  ApiHeader({
    name: IDEMPOTENCY_KEY_HEADER,
    required: false,
    description:
      'Makes a retry safe: the same request with the same key gets the first answer and changes nothing. One key per ' +
      'request, at most 128 printable characters (a UUID is fine). Without it a retry is a new write.',
  }),
  ApiUnprocessableEntityResponse({
    description:
      'The `Idempotency-Key` was used for another target or body (`idempotency_key_reused`): nothing was changed',
  }),
);

/** What the answer of a write carries when it is a retry. */
function reply<T>(response: Response, written: Written<T>): T {
  if (written.replayed) response.setHeader(REPLAYED_HEADER, 'true');
  return written.value;
}

/**
 * Issues for API tokens, agents and scripts (#405, epic #403): read, create and change issues over plain HTTP. Reads
 * are open to any token (`read`), writes to a `read_write` token. The session cookie works too. Archiving, deleting,
 * moving across teams and membership changes are not here. See `docs/guides/api.md`.
 */
@Controller()
@ApiUnauthorizedResponse({ description: 'Not signed in, or the token is unknown, revoked or expired' })
@ApiNotFoundResponse({ description: 'Not found, or not something the caller may see: both answer alike' })
export class IssueApiController {
  constructor(
    private readonly reader: IssueReader,
    private readonly writer: IssueWriter,
  ) {}

  /** The issues of a workspace the caller can see, filtered, sorted and paged. */
  @Get('workspaces/:workspaceId/issues')
  @AllowApiToken('read')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: issuePageSchema })
  @ApiBadRequestResponse({ description: 'A filter, the sort or the cursor is not valid' })
  @ApiServiceUnavailableResponse({ description: 'A search or a text filter took over 5 s and was cancelled' })
  list(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) params: WorkspaceParams,
    @Query({ schema: issueListQuerySchema }) query: IssueListQuery,
  ): Promise<IssuePage> {
    return this.reader.list(user.userId, params.workspaceId, query);
  }

  /** Makes an issue (`issue.create`): in a project, in a team's Triage project, or as a sub-issue. */
  @Post('workspaces/:workspaceId/issues')
  @AllowApiToken('read_write')
  @Header('Cache-Control', 'no-store')
  @idempotencyHeader
  @ApiCreatedResponse({ standardSchema: issueSchema })
  @ApiBadRequestResponse({ description: 'The body is not valid' })
  @ApiForbiddenResponse({ description: 'The API token can only read' })
  @ApiConflictResponse({
    description:
      'The assignee can not see the project, the parent is not valid, the cycle is not one of the project’s team (`invalid_cycle`), or the project is archived',
  })
  @ApiTooManyRequestsResponse({
    description: 'Too many writes by this token, or requests by this person. `Retry-After` says when.',
  })
  async create(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) params: WorkspaceParams,
    @Body({ schema: createIssueBodySchema }) body: CreateIssueBody,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Issue> {
    return reply(response, await this.writer.create(user, params.workspaceId, body, keyOf(key)));
  }

  /** Makes a label of the workspace (`label.create`). A name that is used already, ignoring case, is a `409`. */
  @Post('workspaces/:workspaceId/labels')
  @AllowApiToken('read_write')
  @Header('Cache-Control', 'no-store')
  @idempotencyHeader
  @ApiCreatedResponse({ standardSchema: labelRefSchema })
  @ApiBadRequestResponse({ description: 'The body is not valid' })
  @ApiForbiddenResponse({ description: 'The API token can only read' })
  @ApiConflictResponse({ description: 'A label with this name exists' })
  @ApiTooManyRequestsResponse({
    description: 'Too many writes by this token, or requests by this person. `Retry-After` says when.',
  })
  async createLabel(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceParamsSchema }) params: WorkspaceParams,
    @Body({ schema: createLabelBodySchema }) body: CreateLabelBody,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<LabelRef> {
    return reply(response, await this.writer.createLabel(user, params.workspaceId, body, keyOf(key)));
  }

  /** Adds a status to a team (`team_status.create`). Owners and admins, as in the team's settings. */
  @Post('workspaces/:workspaceId/teams/:teamId/statuses')
  @AllowApiToken('read_write')
  @Header('Cache-Control', 'no-store')
  @idempotencyHeader
  @ApiCreatedResponse({ standardSchema: teamStatusRefSchema })
  @ApiBadRequestResponse({ description: 'The body is not valid, or the team has as many statuses as it may' })
  @ApiForbiddenResponse({ description: 'The caller is not an owner or admin, or the API token can only read' })
  @ApiConflictResponse({ description: 'The team has a status with this name' })
  @ApiTooManyRequestsResponse({
    description: 'Too many writes by this token, or requests by this person. `Retry-After` says when.',
  })
  async createTeamStatus(
    @SignedIn() user: RequestUser,
    @Param({ schema: workspaceTeamParamsSchema }) params: WorkspaceTeamParams,
    @Body({ schema: createTeamStatusBodySchema }) body: CreateTeamStatusBody,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<TeamStatusRef> {
    return reply(response, await this.writer.createTeamStatus(user, params, body, keyOf(key)));
  }

  /** One issue with its description, sub-issues, and the first page of its comments and Activity. */
  @Get('issues/:idOrKey')
  @AllowApiToken('read')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: issueDetailSchema })
  @ApiBadRequestResponse({ description: 'A key that several of the caller’s workspaces have: pass `workspace_id`' })
  get(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueRefParamsSchema }) params: IssueRefParams,
    @Query({ schema: issueGetQuerySchema }) query: IssueGetQuery,
  ): Promise<IssueDetail> {
    const workspace_id = scopedWorkspace(user, query.workspace_id);
    return this.reader.detail(user.userId, params.idOrKey, { ...query, workspace_id });
  }

  /** The comments of an issue, oldest first, paged. */
  @Get('issues/:idOrKey/comments')
  @AllowApiToken('read')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: commentPageSchema })
  comments(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueRefParamsSchema }) params: IssueRefParams,
    @Query({ schema: issuePageQuerySchema }) query: IssuePageQuery,
  ): Promise<CommentPage> {
    const workspace_id = scopedWorkspace(user, query.workspace_id);
    return this.reader.comments(user.userId, params.idOrKey, { ...query, workspace_id });
  }

  /** The Activity of an issue, oldest first, paged. */
  @Get('issues/:idOrKey/activity')
  @AllowApiToken('read')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: activityPageSchema })
  activity(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueRefParamsSchema }) params: IssueRefParams,
    @Query({ schema: issuePageQuerySchema }) query: IssuePageQuery,
  ): Promise<ActivityPage> {
    const workspace_id = scopedWorkspace(user, query.workspace_id);
    return this.reader.activity(user.userId, params.idOrKey, { ...query, workspace_id });
  }

  /**
   * Changes fields of an issue: title, description (against a version), status, priority, assignee (`null` unassigns),
   * due date, parent and cycle (`null` takes the issue out of its cycle). Each field is one mutation (`issue.set_…`), applied in that order; the first one the rules
   * refuse stops the request, and the fields before it stay changed.
   */
  @Patch('issues/:idOrKey')
  @AllowApiToken('read_write')
  @Header('Cache-Control', 'no-store')
  @idempotencyHeader
  @ApiOkResponse({ standardSchema: issueSchema })
  @ApiBadRequestResponse({ description: 'The body is not valid' })
  @ApiForbiddenResponse({ description: 'The API token can only read' })
  @ApiConflictResponse({
    description:
      'The description changed since `description_version` (the body has `current_version`), the cycle is not one of the issue’s team (`invalid_cycle`), or another rule of the data',
  })
  @ApiTooManyRequestsResponse({
    description: 'Too many writes by this token, or requests by this person. `Retry-After` says when.',
  })
  async update(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueRefParamsSchema }) params: IssueRefParams,
    @Query({ schema: issueWriteQuerySchema }) query: IssueWriteQuery,
    @Body({ schema: updateIssueBodySchema }) body: UpdateIssueBody,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Issue> {
    return reply(
      response,
      await this.writer.update(user, params.idOrKey, scopedWorkspace(user, query.workspace_id), body, keyOf(key)),
    );
  }

  /** Adds a label (`issue.add_label`). Adding one the issue has is fine. */
  @Post('issues/:idOrKey/labels')
  @AllowApiToken('read_write')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @idempotencyHeader
  @ApiOkResponse({ standardSchema: issueSchema })
  @ApiBadRequestResponse({ description: 'The body is not valid' })
  @ApiForbiddenResponse({ description: 'The API token can only read' })
  @ApiConflictResponse({ description: 'The issue’s project is archived' })
  @ApiTooManyRequestsResponse({
    description: 'Too many writes by this token, or requests by this person. `Retry-After` says when.',
  })
  async addLabel(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueRefParamsSchema }) params: IssueRefParams,
    @Query({ schema: issueWriteQuerySchema }) query: IssueWriteQuery,
    @Body({ schema: addIssueLabelBodySchema }) body: AddIssueLabelBody,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Issue> {
    return reply(
      response,
      await this.writer.addLabel(
        user,
        params.idOrKey,
        scopedWorkspace(user, query.workspace_id),
        body.label_id,
        keyOf(key),
      ),
    );
  }

  /** Removes a label (`issue.remove_label`). Removing one the issue doesn't have is fine. */
  @Delete('issues/:idOrKey/labels/:labelId')
  @AllowApiToken('read_write')
  @Header('Cache-Control', 'no-store')
  @idempotencyHeader
  @ApiOkResponse({ standardSchema: issueSchema })
  @ApiForbiddenResponse({ description: 'The API token can only read' })
  @ApiConflictResponse({ description: 'The issue’s project is archived' })
  @ApiTooManyRequestsResponse({
    description: 'Too many writes by this token, or requests by this person. `Retry-After` says when.',
  })
  async removeLabel(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueLabelParamsSchema }) params: IssueLabelParams,
    @Query({ schema: issueWriteQuerySchema }) query: IssueWriteQuery,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Issue> {
    return reply(
      response,
      await this.writer.removeLabel(
        user,
        params.idOrKey,
        scopedWorkspace(user, query.workspace_id),
        params.labelId,
        keyOf(key),
      ),
    );
  }

  /**
   * Adds a relation (`issue_relation.add`) from the side of this issue: `blocks`, `blocked_by`, `related`,
   * `duplicate_of` or `duplicated_by`. Adding one that exists is fine. Answers the issue with its relations.
   */
  @Post('issues/:idOrKey/relations')
  @AllowApiToken('read_write')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @idempotencyHeader
  @ApiOkResponse({ standardSchema: issueSchema })
  @ApiBadRequestResponse({ description: 'The body is not valid, or an issue is related to itself' })
  @ApiForbiddenResponse({ description: 'The API token can only read' })
  @ApiNotFoundResponse({ description: 'Either issue is not found, or not one the caller may see: both answer alike' })
  @ApiConflictResponse({ description: 'The project of either issue is archived' })
  @ApiTooManyRequestsResponse({
    description: 'Too many writes by this token, or requests by this person. `Retry-After` says when.',
  })
  async addRelation(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueRefParamsSchema }) params: IssueRefParams,
    @Query({ schema: issueWriteQuerySchema }) query: IssueWriteQuery,
    @Body({ schema: addIssueRelationBodySchema }) body: AddIssueRelationBody,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Issue> {
    return reply(
      response,
      await this.writer.addRelation(user, params.idOrKey, scopedWorkspace(user, query.workspace_id), body, keyOf(key)),
    );
  }

  /**
   * Removes a relation (`issue_relation.remove`) by the `id` the issue lists it with. Answers the issue with its
   * remaining relations.
   */
  @Delete('issues/:idOrKey/relations/:relationId')
  @AllowApiToken('read_write')
  @Header('Cache-Control', 'no-store')
  @idempotencyHeader
  @ApiOkResponse({ standardSchema: issueSchema })
  @ApiForbiddenResponse({ description: 'The API token can only read' })
  @ApiConflictResponse({ description: 'The project of either issue is archived' })
  @ApiTooManyRequestsResponse({
    description: 'Too many writes by this token, or requests by this person. `Retry-After` says when.',
  })
  async removeRelation(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueRelationParamsSchema }) params: IssueRelationParams,
    @Query({ schema: issueWriteQuerySchema }) query: IssueWriteQuery,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Issue> {
    return reply(
      response,
      await this.writer.removeRelation(
        user,
        params.idOrKey,
        scopedWorkspace(user, query.workspace_id),
        params.relationId,
        keyOf(key),
      ),
    );
  }

  /** Adds a comment (`comment.create`). The author is the person the token acts as. */
  @Post('issues/:idOrKey/comments')
  @AllowApiToken('read_write')
  @Header('Cache-Control', 'no-store')
  @idempotencyHeader
  @ApiCreatedResponse({ standardSchema: commentSchema })
  @ApiBadRequestResponse({ description: 'The body is not valid' })
  @ApiForbiddenResponse({ description: 'The API token can only read' })
  @ApiConflictResponse({ description: 'The issue’s project is archived' })
  @ApiTooManyRequestsResponse({
    description: 'Too many writes by this token, or requests by this person. `Retry-After` says when.',
  })
  async comment(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueRefParamsSchema }) params: IssueRefParams,
    @Query({ schema: issueWriteQuerySchema }) query: IssueWriteQuery,
    @Body({ schema: createCommentBodySchema }) body: CreateCommentBody,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Comment> {
    return reply(
      response,
      await this.writer.comment(user, params.idOrKey, scopedWorkspace(user, query.workspace_id), body, keyOf(key)),
    );
  }

  /** Resolves a thread (`comment.set_resolved`), named by its first comment. Fine to repeat. */
  @Put('issues/:idOrKey/comments/:commentId/resolution')
  @AllowApiToken('read_write')
  @Header('Cache-Control', 'no-store')
  @idempotencyHeader
  @ApiOkResponse({ standardSchema: commentSchema })
  @ApiForbiddenResponse({ description: 'The API token can only read' })
  @ApiNotFoundResponse({ description: 'The issue is not found, or the comment is not on it' })
  @ApiConflictResponse({ description: 'A reply, a deleted comment, or the issue’s project is archived' })
  @ApiTooManyRequestsResponse({
    description: 'Too many writes by this token, or requests by this person. `Retry-After` says when.',
  })
  async resolve(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueCommentParamsSchema }) params: IssueCommentParams,
    @Query({ schema: issueWriteQuerySchema }) query: IssueWriteQuery,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Comment> {
    return reply(
      response,
      await this.writer.setResolved(
        user,
        params.idOrKey,
        scopedWorkspace(user, query.workspace_id),
        params.commentId,
        true,
        keyOf(key),
      ),
    );
  }

  /** Reopens a resolved thread. Fine to repeat. */
  @Delete('issues/:idOrKey/comments/:commentId/resolution')
  @AllowApiToken('read_write')
  @Header('Cache-Control', 'no-store')
  @idempotencyHeader
  @ApiOkResponse({ standardSchema: commentSchema })
  @ApiForbiddenResponse({ description: 'The API token can only read' })
  @ApiNotFoundResponse({ description: 'The issue is not found, or the comment is not on it' })
  @ApiConflictResponse({ description: 'A reply, a deleted comment, or the issue’s project is archived' })
  @ApiTooManyRequestsResponse({
    description: 'Too many writes by this token, or requests by this person. `Retry-After` says when.',
  })
  async reopen(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueCommentParamsSchema }) params: IssueCommentParams,
    @Query({ schema: issueWriteQuerySchema }) query: IssueWriteQuery,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Comment> {
    return reply(
      response,
      await this.writer.setResolved(
        user,
        params.idOrKey,
        scopedWorkspace(user, query.workspace_id),
        params.commentId,
        false,
        keyOf(key),
      ),
    );
  }

  /** Adds the caller’s emoji (`reaction.add`) to the description, or to the comment `comment_id` names. */
  @Put('issues/:idOrKey/reactions/:emoji')
  @AllowApiToken('read_write')
  @Header('Cache-Control', 'no-store')
  @idempotencyHeader
  @ApiOkResponse({ standardSchema: reactionListSchema })
  @ApiBadRequestResponse({ description: 'Not one emoji' })
  @ApiForbiddenResponse({ description: 'The API token can only read' })
  @ApiNotFoundResponse({ description: 'The issue is not found, or the comment is not on it' })
  @ApiConflictResponse({ description: 'A deleted comment, or the issue’s project is archived' })
  @ApiTooManyRequestsResponse({
    description: 'Too many writes by this token, or requests by this person. `Retry-After` says when.',
  })
  async addReaction(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueReactionParamsSchema }) params: IssueReactionParams,
    @Query({ schema: issueReactionQuerySchema }) query: IssueReactionQuery,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ReactionList> {
    const what = { commentId: query.comment_id ?? null, emoji: params.emoji, add: true };
    return reply(
      response,
      await this.writer.react(user, params.idOrKey, scopedWorkspace(user, query.workspace_id), what, keyOf(key)),
    );
  }

  /** Takes the caller’s emoji away (`reaction.remove`). One that is not there is fine. */
  @Delete('issues/:idOrKey/reactions/:emoji')
  @AllowApiToken('read_write')
  @Header('Cache-Control', 'no-store')
  @idempotencyHeader
  @ApiOkResponse({ standardSchema: reactionListSchema })
  @ApiBadRequestResponse({ description: 'Not one emoji' })
  @ApiForbiddenResponse({ description: 'The API token can only read' })
  @ApiNotFoundResponse({ description: 'The issue is not found, or the comment is not on it' })
  @ApiConflictResponse({ description: 'A deleted comment, or the issue’s project is archived' })
  @ApiTooManyRequestsResponse({
    description: 'Too many writes by this token, or requests by this person. `Retry-After` says when.',
  })
  async removeReaction(
    @SignedIn() user: RequestUser,
    @Param({ schema: issueReactionParamsSchema }) params: IssueReactionParams,
    @Query({ schema: issueReactionQuerySchema }) query: IssueReactionQuery,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<ReactionList> {
    const what = { commentId: query.comment_id ?? null, emoji: params.emoji, add: false };
    return reply(
      response,
      await this.writer.react(user, params.idOrKey, scopedWorkspace(user, query.workspace_id), what, keyOf(key)),
    );
  }
}
