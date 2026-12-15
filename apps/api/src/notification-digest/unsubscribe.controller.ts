import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBadRequestResponse, ApiNotFoundResponse, ApiOkResponse, ApiTooManyRequestsResponse } from '@nestjs/swagger';
import {
  type NotificationUnsubscribeBody,
  type NotificationUnsubscribeQuery,
  type NotificationUnsubscribeResult,
  notificationUnsubscribeBodySchema,
  notificationUnsubscribeQuerySchema,
  notificationUnsubscribeResultSchema,
} from '@thrustq/shared';
import type { Request, Response } from 'express';
import { Public } from '../actor/actor.guard.js';
import { clientIp } from '../common/client-ip.js';
import { toApiIssues, ValidationException } from '../common/errors.js';
import { CONFIG, type Config } from '../config/config.js';
import { UnsubscribeService } from './unsubscribe.service.js';

/** One-click unsubscribe from the notification email digest (#445, P11). */
@Controller('notifications')
export class UnsubscribeController {
  constructor(
    private readonly unsubscribing: UnsubscribeService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  /**
   * Turns off the email switch of a signed token, without a session. Public and POST only: opening a link must never
   * change anything (mail scanners open every link), so the digest's links open a page whose button POSTs here, and the
   * `List-Unsubscribe` header's URL is this one (RFC 8058: a mail provider POSTs the form field `List-Unsubscribe=One-Click`
   * to it, with no cookie and no `Origin`). The token is in the query (the header's URL) or in the JSON body (the page).
   * Answers 200 for every genuine token, whether or not a switch changed. An unknown or forged token is 404. A token
   * is never logged: the request log has no query string.
   */
  @Post('unsubscribe')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ standardSchema: notificationUnsubscribeResultSchema })
  @ApiBadRequestResponse({ description: 'No token, or not the shape of one' })
  @ApiNotFoundResponse({ description: 'Not a token this API signed' })
  @ApiTooManyRequestsResponse({ description: 'Too many from this IP. `Retry-After` says when to try again.' })
  async unsubscribe(
    @Query({ schema: notificationUnsubscribeQuerySchema }) query: NotificationUnsubscribeQuery,
    // Optional: a mail provider sends the form field `List-Unsubscribe=One-Click`, and a client may send nothing.
    @Body({ schema: notificationUnsubscribeBodySchema.optional() }) body: NotificationUnsubscribeBody | undefined,
    @Req() http: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<NotificationUnsubscribeResult> {
    response.setHeader('Cache-Control', 'no-store');
    const token = query.token ?? body?.token;
    if (token === undefined) throw new BadRequestException('The unsubscribe token is missing');
    return this.unsubscribing.unsubscribe(
      token,
      clientIp(http.socket.remoteAddress, http.headers['x-forwarded-for'], this.config.TRUSTED_PROXY_HOPS),
    );
  }
}
