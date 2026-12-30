import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Inject,
  NotFoundException,
  Put,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import {
  type PushConfig,
  type PushEndpoint,
  type PushSubscribed,
  type PushSubscriptionInput,
  type PushUnsubscribed,
  pushConfigSchema,
  pushEndpointSchema,
  pushSubscribedSchema,
  pushSubscriptionSchema,
  pushUnsubscribedSchema,
} from '@thrustq/shared';
import { SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { CONFIG, type Config } from '../config/config.js';
import { webhookUrlProblem } from '../webhook/webhook-url.js';
import { VAPID_KEYS } from './push-keys.js';
import { PushSubscriptions } from './push-subscriptions.js';
import { usableSubscriptionKeys, type VapidKeys } from './web-push.js';

/**
 * Turning web push on and off for the browser in use (#704). Browser session only: no route opts in to API tokens, so
 * a token can't point push at an address of its own. Every query is by the person's id.
 */
@Controller('push')
@ApiUnauthorizedResponse({ description: 'Not signed in' })
@ApiForbiddenResponse({
  description: 'The request used an API token, or did not come from the web app (the `Origin` check)',
})
export class PushController {
  constructor(
    private readonly subscriptions: PushSubscriptions,
    @Inject(VAPID_KEYS) private readonly keys: VapidKeys | null,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  /** What a browser subscribes with, or `public_key: null` when this server has no web push. */
  @Get('config')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: pushConfigSchema })
  configuration(): PushConfig {
    return { public_key: this.keys?.publicKey ?? null };
  }

  /** Keeps this browser's subscription until it is removed or the session it was made in ends. */
  @Put('subscriptions')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: pushSubscribedSchema })
  @ApiNotFoundResponse({ description: 'This server has no web push' })
  async subscribe(
    @SignedIn() signedIn: RequestUser,
    @Body({ schema: pushSubscriptionSchema }) input: PushSubscriptionInput,
  ): Promise<PushSubscribed> {
    if (!this.keys) throw new NotFoundException('Push notifications are not set up on this server');
    if (!signedIn.sessionId) throw new UnauthorizedException();
    // The save-time rule, as for a webhook. Whether the address is public is checked at every send.
    const problem = webhookUrlProblem(input.endpoint, this.config.NODE_ENV === 'production');
    if (problem) throw new BadRequestException(`The endpoint is not valid: ${problem}`);
    if (!usableSubscriptionKeys(input.keys)) throw new BadRequestException('The subscription keys are not valid');
    await this.subscriptions.save(signedIn.userId, signedIn.sessionId, input);
    return { status: 'subscribed' };
  }

  /** Forgets this browser's subscription. Asking twice, or for one that is not there, is fine. */
  @Delete('subscriptions')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: pushUnsubscribedSchema })
  async unsubscribe(
    @SignedIn() signedIn: RequestUser,
    @Body({ schema: pushEndpointSchema }) input: PushEndpoint,
  ): Promise<PushUnsubscribed> {
    await this.subscriptions.remove(signedIn.userId, input.endpoint);
    return { status: 'unsubscribed' };
  }
}
