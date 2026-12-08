import { Body, Controller, Header, Post } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type CreatedWorkspace,
  type CreateWorkspace,
  createdWorkspaceSchema,
  createWorkspaceSchema,
} from '@thrustq/shared';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { WorkspaceService } from './workspace.service.js';

@Controller('workspaces')
export class WorkspaceController {
  constructor(private readonly workspaces: WorkspaceService) {}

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
}
