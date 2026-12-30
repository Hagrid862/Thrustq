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
import { GithubWebhookService } from './github-webhook.service.js';
import { GITLAB_TOKEN_HEADER } from './gitlab-token.js';

/** The URL of a GitLab project or group webhook (docs/guides/github.md#gitlab). No session: the token is the proof. */
@Controller('integrations/gitlab')
export class GitlabWebhookController {
  constructor(
    private readonly webhooks: GithubWebhookService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  /**
   * Takes a delivery from GitLab, with the secret token in `X-Gitlab-Token`. It reads merge request and push events;
   * others are accepted and ignored. At most 5 MB.
   */
  @Public()
  @Post(':integrationId/webhook')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: githubWebhookAnswerSchema })
  @ApiUnauthorizedResponse({ description: 'The token does not match, or there is no such integration' })
  @ApiForbiddenResponse({ description: 'Whoever made the secret is no longer an owner of the workspace' })
  receive(
    @Param({ schema: githubWebhookParamsSchema }) params: GithubWebhookParams,
    @Req() request: Request,
  ): Promise<GithubWebhookAnswer> {
    return this.webhooks.receiveGitlab({
      integrationId: params.integrationId,
      body: Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0),
      contentType: request.get('content-type'),
      signature: request.get(GITLAB_TOKEN_HEADER),
      event: request.get('x-gitlab-event'),
      ip: clientIp(request.socket.remoteAddress, request.headers['x-forwarded-for'], this.config.TRUSTED_PROXY_HOPS),
    });
  }
}
