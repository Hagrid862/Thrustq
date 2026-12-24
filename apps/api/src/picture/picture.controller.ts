import { Controller, Delete, Get, Header, Param, Put, Req, Res } from '@nestjs/common';
import {
  ApiBody,
  ApiConsumes,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
} from '@nestjs/swagger';
import {
  type CurrentPicture,
  currentPictureSchema,
  PICTURE_TYPES,
  type PictureParams,
  pictureParamsSchema,
  type WorkspaceLogoParams,
  workspaceLogoParamsSchema,
} from '@thrustq/shared';
import type { Request, Response } from 'express';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { PictureService } from './picture.service.js';

const binary = { schema: { type: 'string', format: 'binary' } } as const;
const PICTURE_BODY = 'The picture itself as the body, with its `Content-Type`: PNG, JPEG or WebP, 512 KiB at most';

/** Avatars and workspace logos (#700). Browser session only: no API token reaches these. */
@Controller()
export class PictureController {
  constructor(private readonly pictures: PictureService) {}

  /** Sets the signed-in person's own picture. */
  @Put('me/avatar')
  @Header('Cache-Control', 'no-store')
  @ApiConsumes(...PICTURE_TYPES)
  @ApiBody({ description: PICTURE_BODY, ...binary })
  @ApiOkResponse({ standardSchema: currentPictureSchema })
  setAvatar(@SignedIn() signedIn: RequestUser, @Req() request: Request): Promise<CurrentPicture> {
    return this.pictures.setAvatar(signedIn.userId, request.body);
  }

  /** Back to the initials. */
  @Delete('me/avatar')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: currentPictureSchema, description: 'The person has no picture now' })
  removeAvatar(@SignedIn() signedIn: RequestUser): Promise<CurrentPicture> {
    return this.pictures.removeAvatar(signedIn.userId);
  }

  /** Sets the workspace's logo. Owners only. */
  @Put('workspaces/:workspaceId/logo')
  @Header('Cache-Control', 'no-store')
  @ApiConsumes(...PICTURE_TYPES)
  @ApiBody({ description: PICTURE_BODY, ...binary })
  @ApiOkResponse({ standardSchema: currentPictureSchema })
  @ApiForbiddenResponse({ description: 'The person is a member but not an owner, or the `Origin` check failed' })
  @ApiNotFoundResponse({ description: 'No such workspace, or the person is not a current member of it' })
  setLogo(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: workspaceLogoParamsSchema }) params: WorkspaceLogoParams,
    @Req() request: Request,
  ): Promise<CurrentPicture> {
    return this.pictures.setLogo(signedIn.userId, params.workspaceId, request.body);
  }

  @Delete('workspaces/:workspaceId/logo')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: currentPictureSchema, description: 'The workspace has no logo now' })
  @ApiForbiddenResponse({ description: 'The person is a member but not an owner, or the `Origin` check failed' })
  @ApiNotFoundResponse({ description: 'No such workspace, or the person is not a current member of it' })
  removeLogo(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: workspaceLogoParamsSchema }) params: WorkspaceLogoParams,
  ): Promise<CurrentPicture> {
    return this.pictures.removeLogo(signedIn.userId, params.workspaceId);
  }

  /**
   * A picture's bytes. An avatar is for its person and for whoever shares a workspace with them, a logo for the
   * workspace's members. A picture never changes under its id, so the browser may keep it.
   */
  @Get('pictures/:pictureId')
  @ApiProduces(...PICTURE_TYPES)
  @ApiOkResponse({ description: 'The picture', content: { 'image/*': binary } })
  @ApiNotFoundResponse({ description: 'No such picture, or the person may not see it' })
  async read(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: pictureParamsSchema }) params: PictureParams,
    @Res() response: Response,
  ): Promise<void> {
    const file = await this.pictures.read(signedIn.userId, params.pictureId);
    response.setHeader('Content-Type', file.contentType);
    response.setHeader('Cache-Control', 'private, max-age=604800, immutable');
    response.end(file.data);
  }
}
