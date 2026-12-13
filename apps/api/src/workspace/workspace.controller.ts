import { Body, Controller, Get, Header, Logger, Param, Post, Res } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type CreatedWorkspace,
  type CreateWorkspace,
  createdWorkspaceSchema,
  createWorkspaceSchema,
  type WorkspaceExportParams,
  workspaceExportParamsSchema,
} from '@thrustq/shared';
import type { Response } from 'express';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { WorkspaceService } from './workspace.service.js';
import { WorkspaceExportService } from './workspace-export.service.js';

@Controller('workspaces')
export class WorkspaceController {
  private readonly logger = new Logger(WorkspaceController.name);

  constructor(
    private readonly workspaces: WorkspaceService,
    private readonly exports: WorkspaceExportService,
  ) {}

  /**
   * Creates a workspace (F1): the signed-in person becomes its owner, and its first team, named like it, gets its
   * Triage project. Only for someone not in a workspace yet (D13), and only the first user or an allowlisted one
   * (D17). The rows reach the client through sync; the answer names them.
   */
  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: createdWorkspaceSchema })
  @ApiUnauthorizedResponse({ description: 'Not signed in' })
  @ApiForbiddenResponse({
    description: 'The person may not create a workspace (invite-only, D17), or the `Origin` check failed',
  })
  @ApiConflictResponse({ description: 'The person is already in a workspace (D13), or the chosen slug is taken' })
  create(
    @SignedIn() signedIn: RequestUser,
    @Body({ schema: createWorkspaceSchema }) input: CreateWorkspace,
  ): Promise<CreatedWorkspace> {
    return this.workspaces.create(signedIn.userId, input);
  }

  /**
   * The owner's export of the workspace (#133, docs/guides/workspace-export.md): one JSON file, streamed, with the
   * members, teams, projects, labels and every issue with its comments and Activity. Owners only: a member gets 403.
   * Online, like the other plain endpoints. The answer is an attachment, so a link to it downloads the file.
   */
  @Get(':workspaceId/export')
  @ApiOkResponse({
    description:
      'The export file, `application/json` (`workspaceExportSchema` in `@thrustq/shared`), sent as an attachment and streamed',
    content: { 'application/json': { schema: { type: 'object', additionalProperties: true } } },
  })
  @ApiProduces('application/json')
  @ApiUnauthorizedResponse({ description: 'Not signed in' })
  @ApiForbiddenResponse({ description: 'The person is a member of the workspace but not an owner (D3)' })
  @ApiNotFoundResponse({ description: 'No such workspace, or the person is not a current member of it' })
  async export(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: workspaceExportParamsSchema }) params: WorkspaceExportParams,
    @Res() response: Response,
  ): Promise<void> {
    // Gone when the connection closes: a write after that rejects instead of waiting for a drain that never comes.
    let closed = false;
    response.once('close', () => {
      closed = true;
    });
    const write = (chunk: string) =>
      new Promise<void>((resolve, reject) => {
        if (closed) return reject(new Error('The client closed the connection'));
        if (response.write(chunk)) return resolve();
        const done = () => {
          response.off('drain', onDrain);
          response.off('close', onClose);
        };
        const onDrain = () => {
          done();
          resolve();
        };
        const onClose = () => {
          done();
          reject(new Error('The client closed the connection'));
        };
        response.once('drain', onDrain);
        response.once('close', onClose);
      });

    try {
      await this.exports.export(signedIn.userId, params.workspaceId, {
        start: ({ filename }) => {
          response.status(200);
          // `@Header` is not applied to a handler that owns the response (`@Res()`), so the headers are set here.
          response.setHeader('Cache-Control', 'no-store');
          response.setHeader('Content-Type', 'application/json; charset=utf-8');
          response.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
          response.setHeader('X-Content-Type-Options', 'nosniff');
        },
        write,
      });
      response.end();
    } catch (error) {
      // Before the first byte: an ordinary error answer (401/403/404 through the error filter).
      if (!response.headersSent) throw error;
      // After it, the status is sent. End the connection abnormally so the download fails instead of looking like a
      // complete file, and say why in the log (a client that went away is not an error).
      if (!closed)
        this.logger.error('The workspace export failed halfway', error instanceof Error ? error.stack : error);
      response.destroy();
    }
  }
}
