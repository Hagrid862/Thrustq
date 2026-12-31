import { Controller, Header, HttpCode, Inject, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiForbiddenResponse, ApiOkResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import {
  type GithubAppWebhookParams,
  type GithubWebhookAnswer,
  githubAppWebhookParamsSchema,
  githubWebhookAnswerSchema,
} from '@thrustq/shared';
import type { Request } from 'express';
import { Public } from '../actor/actor.guard.js';
import { clientIp } from '../common/client-ip.js';
import { CONFIG, type Config } from '../config/config.js';
import { GITHUB_SIGNATURE_HEADER } from '../github/github-signature.js';
import { GithubAppEnabled } from './github-app-enabled.guard.js';
import { GithubAppWebhookService } from './github-app-webhook.service.js';

/** The webhook URL of a workspace's GitHub App (docs/guides/github-app.md). No session: the signature is the proof. */
@Controller('integrations/github-app')
@UseGuards(GithubAppEnabled)
export class GithubAppWebhookController {
  constructor(
    private readonly webhooks: GithubAppWebhookService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  /** Takes a delivery from GitHub, signed with `X-Hub-Signature-256`. At most 5 MB. */
  @Public()
  @Post(':workspaceId/webhook')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: githubWebhookAnswerSchema })
  @ApiUnauthorizedResponse({ description: 'The signature does not match, or there is no app' })
  @ApiForbiddenResponse({ description: 'Signed, but whoever connected the app is no longer an owner' })
  receive(
    @Param({ schema: githubAppWebhookParamsSchema }) params: GithubAppWebhookParams,
    @Req() request: Request,
  ): Promise<GithubWebhookAnswer> {
    return this.webhooks.receive({
      workspaceId: params.workspaceId,
      body: Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0),
      signature: request.get(GITHUB_SIGNATURE_HEADER),
      event: request.get('x-github-event'),
      ip: clientIp(request.socket.remoteAddress, request.headers['x-forwarded-for'], this.config.TRUSTED_PROXY_HOPS),
    });
  }
}
