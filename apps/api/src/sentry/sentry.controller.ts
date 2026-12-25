import { Body, Controller, Delete, Get, Header, HttpCode, Inject, Param, Post, Put, Query, Req } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { type ActingWorkspaceQuery, actingWorkspaceQuerySchema } from '@thrustq/shared';
import {
  type SaveSentryIntegration,
  type SentryIntegrationState,
  type SentryWebhookAnswer,
  type SentryWebhookParams,
  saveSentryIntegrationSchema,
  sentryIntegrationStateSchema,
  sentryWebhookAnswerSchema,
  sentryWebhookParamsSchema,
} from '@thrustq/shared/sentry';
import type { Request } from 'express';
import { Public, SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { clientIp } from '../common/client-ip.js';
import { CONFIG, type Config } from '../config/config.js';
import { SentrySettings } from './sentry-settings.service.js';
import { SENTRY_SIGNATURE_HEADER } from './sentry-signature.js';
import { SentryWebhookService } from './sentry-webhook.service.js';

/** The Sentry integration of a workspace the signed-in person owns. Browser session only; online only. */
@Controller('integrations/sentry')
export class SentrySettingsController {
  constructor(private readonly settings: SentrySettings) {}

  /** The integration, or `null`. Never the secret. */
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: sentryIntegrationStateSchema })
  @ApiUnauthorizedResponse({ description: 'Not signed in' })
  @ApiForbiddenResponse({ description: 'The person is a member, not an owner (D3), or the request used an API token' })
  get(
    @SignedIn() signedIn: RequestUser,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
  ): Promise<SentryIntegrationState> {
    return this.settings.get(signedIn.userId, query.workspace_id);
  }

  /** Connects, or changes the project or Sentry's client secret. */
  @Put()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: sentryIntegrationStateSchema })
  @ApiUnauthorizedResponse({ description: 'Not signed in' })
  @ApiForbiddenResponse({ description: 'The person is a member, not an owner (D3), or the request used an API token' })
  @ApiNotFoundResponse({ description: 'There is no such project in the person’s workspace' })
  @ApiConflictResponse({ description: 'The project is archived' })
  save(
    @SignedIn() signedIn: RequestUser,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
    @Body({ schema: saveSentryIntegrationSchema }) body: SaveSentryIntegration,
  ): Promise<SentryIntegrationState> {
    return this.settings.save(signedIn.userId, query.workspace_id, body);
  }

  /** Disconnects. The issues already made stay. */
  @Delete()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: sentryIntegrationStateSchema })
  @ApiUnauthorizedResponse({ description: 'Not signed in' })
  @ApiForbiddenResponse({ description: 'The person is a member, not an owner (D3), or the request used an API token' })
  @ApiNotFoundResponse({ description: 'The workspace has no Sentry integration' })
  remove(
    @SignedIn() signedIn: RequestUser,
    @Query({ schema: actingWorkspaceQuerySchema }) query: ActingWorkspaceQuery,
  ): Promise<SentryIntegrationState> {
    return this.settings.remove(signedIn.userId, query.workspace_id);
  }
}

/** The webhook URL of a Sentry internal integration (docs/guides/sentry.md). No session: the signature is the proof. */
@Controller('integrations/sentry')
export class SentryWebhookController {
  constructor(
    private readonly webhooks: SentryWebhookService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  /**
   * Takes a delivery from Sentry, signed with `Sentry-Hook-Signature`. An issue alert or a new issue makes one Thrustq
   * issue; anything else is accepted and ignored. At most 5 MB.
   */
  @Public()
  @Post(':integrationId/webhook')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: sentryWebhookAnswerSchema })
  @ApiUnauthorizedResponse({ description: 'The signature does not match, or there is no such integration' })
  @ApiForbiddenResponse({ description: 'Whoever entered the secret is no longer an owner of the workspace' })
  receive(
    @Param({ schema: sentryWebhookParamsSchema }) params: SentryWebhookParams,
    @Req() request: Request,
  ): Promise<SentryWebhookAnswer> {
    return this.webhooks.receive({
      integrationId: params.integrationId,
      body: Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0),
      signature: request.get(SENTRY_SIGNATURE_HEADER),
      resource: request.get('sentry-hook-resource'),
      ip: clientIp(request.socket.remoteAddress, request.headers['x-forwarded-for'], this.config.TRUSTED_PROXY_HOPS),
    });
  }
}
