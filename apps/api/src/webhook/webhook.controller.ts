import { Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type CreateWebhook,
  createWebhookSchema,
  type UpdateWebhook,
  updateWebhookSchema,
  type Webhook,
  type WebhookList,
  type WebhookParams,
  type WebhookWithSecret,
  webhookListSchema,
  webhookParamsSchema,
  webhookSchema,
  webhookWithSecretSchema,
} from '@thrustq/shared';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { WebhookService } from './webhook.service.js';

/**
 * Webhooks of the signed-in owner's workspace (#440, P12 to P14): management only, delivery is #443. Browser session
 * only: no route opts in with `@AllowApiToken`, so every API token gets 403, and a leaked token can't point a webhook
 * at an address of its own. Online only: webhooks don't sync.
 */
@Controller('webhooks')
@ApiUnauthorizedResponse({ description: 'Not signed in' })
@ApiForbiddenResponse({ description: 'The person is a member, not an owner (D3), or the request used an API token' })
@ApiNotFoundResponse({ description: 'The person is in no workspace, or the webhook or team is not theirs' })
export class WebhookController {
  constructor(private readonly webhooks: WebhookService) {}

  /**
   * Makes a webhook for the workspace, or for one team. The signing secret is in the answer and shown once: only an
   * encrypted copy is kept. `http://localhost` is accepted outside production only.
   */
  @Post()
  @Header('Cache-Control', 'no-store')
  @ApiCreatedResponse({ standardSchema: webhookWithSecretSchema })
  @ApiBadRequestResponse({ description: 'The url is not an https address (or http://localhost in development)' })
  create(
    @SignedIn() signedIn: RequestUser,
    @Body({ schema: createWebhookSchema }) body: CreateWebhook,
  ): Promise<WebhookWithSecret> {
    return this.webhooks.create(signedIn.userId, body);
  }

  /** The workspace's webhooks, newest first. Never the secret. */
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: webhookListSchema })
  list(@SignedIn() signedIn: RequestUser): Promise<WebhookList> {
    return this.webhooks.list(signedIn.userId);
  }

  /** Changes the url, the events, the team (`null` for the whole workspace) or turns the webhook on or off. */
  @Patch(':webhookId')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: webhookSchema })
  @ApiBadRequestResponse({ description: 'The url is not an https address (or http://localhost in development)' })
  update(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: webhookParamsSchema }) params: WebhookParams,
    @Body({ schema: updateWebhookSchema }) body: UpdateWebhook,
  ): Promise<Webhook> {
    return this.webhooks.update(signedIn.userId, params.webhookId, body);
  }

  /** Deletes a webhook and its deliveries. */
  @Delete(':webhookId')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: webhookSchema })
  remove(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: webhookParamsSchema }) params: WebhookParams,
  ): Promise<Webhook> {
    return this.webhooks.remove(signedIn.userId, params.webhookId);
  }

  /** Makes a new signing secret. It is in the answer and shown once; the old one stops working at once. */
  @Post(':webhookId/rotate-secret')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: webhookWithSecretSchema })
  rotateSecret(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: webhookParamsSchema }) params: WebhookParams,
  ): Promise<WebhookWithSecret> {
    return this.webhooks.rotateSecret(signedIn.userId, params.webhookId);
  }
}
