import { Controller, Header, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { ApiForbiddenResponse, ApiOkResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import {
  type GithubWebhookAnswer,
  type GithubWebhookParams,
  githubWebhookAnswerSchema,
  githubWebhookParamsSchema,
} from '@thrustq/shared';
import type { Request } from 'express';
import { Public } from '../actor/actor.guard.js';
import { clientIp } from '../common/client-ip.js';
import { CONFIG, type Config } from '../config/config.js';
import { GITHUB_SIGNATURE_HEADER } from './github-signature.js';
import { GithubWebhookService } from './github-webhook.service.js';

/** The payload URL of a repository webhook (docs/guides/github.md). No session: the signature is the proof. */
@Controller('integrations/github')
export class GithubWebhookController {
  constructor(
    private readonly webhooks: GithubWebhookService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  /**
   * Takes a delivery from GitHub, signed with `X-Hub-Signature-256`. It reads `pull_request`, `pull_request_review` and
   * `push`; other events are accepted and ignored. At most 5 MB.
   */
  @Public()
  @Post(':integrationId/webhook')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: githubWebhookAnswerSchema })
  @ApiUnauthorizedResponse({ description: 'The signature does not match, or there is no such integration' })
  @ApiForbiddenResponse({ description: 'Signed, but whoever made the secret is no longer an owner of the workspace' })
  receive(
    @Param({ schema: githubWebhookParamsSchema }) params: GithubWebhookParams,
    @Req() request: Request,
  ): Promise<GithubWebhookAnswer> {
    return this.webhooks.receive({
      integrationId: params.integrationId,
      body: Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0),
      contentType: request.get('content-type'),
      signature: request.get(GITHUB_SIGNATURE_HEADER),
      event: request.get('x-github-event'),
      ip: clientIp(request.socket.remoteAddress, request.headers['x-forwarded-for'], this.config.TRUSTED_PROXY_HOPS),
    });
  }
}
