import { Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  type ActingWorkspaceQuery,
  actingWorkspaceQuerySchema,
  type CreateWebhook,
  createWebhookSchema,
  type UpdateWebhook,
  updateWebhookSchema,
  type Webhook,
  type WebhookDelivery,
  type WebhookDeliveryList,
  type WebhookDeliveryParams,
  type WebhookList,
  type WebhookParams,
  type WebhookWithSecret,
  webhookDeliveryListSchema,
  webhookDeliveryParamsSchema,
  webhookDeliverySchema,
  webhookListSchema,
  webhookParamsSchema,
  webhookSchema,
  webhookWithSecretSchema,
} from '@thrustq/shared';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { WebhookService } from './webhook.service.js';
import { WebhookManual } from './webhook-manual.service.js';

/**
 * Webhooks of the signed-in owner's workspace (#440, P12 to P14): management, the delivery log and the manual sends of
 * #446; delivery itself is #443. Browser session
 * only: no route opts in with `@AllowApiToken`, so every API token gets 403, and a leaked token can't point a webhook
 * at an address of its own. Online only: webhooks don't sync.
 */
@Controller('webhooks')
@ApiUnauthorizedResponse({ description: 'Not signed in' })
@ApiForbiddenResponse({ description: 'The person is a member, not an owner (D3), or the request used an API token' })
@ApiNotFoundResponse({ description: 'The person is not in the workspace, or the webhook or team is not of it' })
export class WebhookController {
  constructor(
    private readonly webhooks: WebhookService,
    private readonly manual: WebhookManual,
  ) {}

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
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
  ): Promise<WebhookWithSecret> {
    return this.webhooks.create(signedIn.userId, body, query.workspace_id);
  }

  /** The workspace's webhooks, newest first. Never the secret. */
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: webhookListSchema })
  list(
    @SignedIn() signedIn: RequestUser,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
  ): Promise<WebhookList> {
    return this.webhooks.list(signedIn.userId, query.workspace_id);
  }

  /**
   * Changes the url, the events, the team (`null` for the whole workspace) or turns the webhook on or off. Turning on a
   * webhook whose creator is no longer an owner makes the signed-in owner its creator.
   */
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

  /** The creator becomes the signed-in owner: the webhook acts with their visibility. It does not turn it on. */
  @Post(':webhookId/take-over')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: webhookSchema })
  takeOver(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: webhookParamsSchema }) params: WebhookParams,
  ): Promise<Webhook> {
    return this.webhooks.takeOver(signedIn.userId, params.webhookId);
  }

  /** The newest 50 attempts to deliver to this webhook, newest first: the event, the status, the duration, the time. */
  @Get(':webhookId/deliveries')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: webhookDeliveryListSchema })
  deliveries(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: webhookParamsSchema }) params: WebhookParams,
  ): Promise<WebhookDeliveryList> {
    return this.manual.list(signedIn.userId, params.webhookId);
  }

  /**
   * Queues a test event (`ping`) to this webhook. It goes out within about 10 seconds, through the same delivery and
   * address checks as any event, and shows in the log. At most 10 test events and redeliveries a minute per webhook.
   */
  @Post(':webhookId/ping')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: webhookDeliverySchema })
  @ApiConflictResponse({
    description: 'The webhook is off, its creator is no longer an owner, or its secret can not be read',
  })
  @ApiTooManyRequestsResponse({ description: 'More than 10 test events and redeliveries in a minute for this webhook' })
  ping(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: webhookParamsSchema }) params: WebhookParams,
  ): Promise<WebhookDelivery> {
    return this.manual.ping(signedIn.userId, params.webhookId);
  }

  /**
   * Queues the event of a log entry to be sent again, as one attempt that is never retried. A test event can't be
   * redelivered, nor an event that is still being tried. Same delivery, address checks and limit as the test event.
   */
  @Post(':webhookId/deliveries/:deliveryId/redeliver')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: webhookDeliverySchema })
  @ApiConflictResponse({
    description:
      'The webhook is off, its creator is no longer an owner, its secret can not be read, the entry is a test event, or its event is still being tried',
  })
  @ApiTooManyRequestsResponse({ description: 'More than 10 test events and redeliveries in a minute for this webhook' })
  redeliver(
    @SignedIn() signedIn: RequestUser,
    @Param({ schema: webhookDeliveryParamsSchema }) params: WebhookDeliveryParams,
  ): Promise<WebhookDelivery> {
    return this.manual.redeliver(signedIn.userId, params.webhookId, params.deliveryId);
  }
}
