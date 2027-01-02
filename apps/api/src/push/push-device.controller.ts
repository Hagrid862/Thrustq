import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Header,
  Inject,
  NotFoundException,
  Put,
} from '@nestjs/common';
import { ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import {
  type PushDeviceConfig,
  type PushDeviceInput,
  type PushDeviceRegistered,
  type PushDeviceRemoved,
  type PushDeviceToken,
  pushDeviceConfigSchema,
  pushDeviceRegisteredSchema,
  pushDeviceRemovedSchema,
  pushDeviceSchema,
  pushDeviceTokenSchema,
} from '@thrustq/shared';
import { AllowApiToken, SignedIn } from '../actor/actor.guard.js';
import type { RequestUser } from '../actor/actor-resolver.js';
import { NATIVE_PUSH, type NativePush } from './native-push.js';
import { PushDevices } from './push-devices.js';

/**
 * Turning push on and off for a device of the mobile app, which signs in with an API token. A device token is no
 * address: it only ever goes to Apple or Google, for our app. Every query is by the person's id.
 */
@Controller('push/devices')
@ApiUnauthorizedResponse({ description: 'Not signed in' })
export class PushDeviceController {
  constructor(
    private readonly devices: PushDevices,
    @Inject(NATIVE_PUSH) private readonly native: NativePush,
  ) {}

  /** The platforms this server can push to. The app asks for the permission only for one that is `true`. */
  @Get('config')
  @AllowApiToken('read')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: pushDeviceConfigSchema })
  configuration(): PushDeviceConfig {
    return { ios: this.native.platforms.includes('ios'), android: this.native.platforms.includes('android') };
  }

  /** Keeps this device until it is removed or the API token it was registered with ends. */
  @Put()
  @AllowApiToken('read_write')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: pushDeviceRegisteredSchema })
  @ApiForbiddenResponse({ description: 'A browser session, or an API token that can only read' })
  @ApiNotFoundResponse({ description: 'This server has no push for the platform' })
  async register(
    @SignedIn() signedIn: RequestUser,
    @Body({ schema: pushDeviceSchema }) input: PushDeviceInput,
  ): Promise<PushDeviceRegistered> {
    const { credential } = signedIn;
    if (!credential) throw new ForbiddenException('A device is registered with the API token of the app');
    if (!this.native.platforms.includes(input.platform)) {
      throw new NotFoundException('Push notifications are not set up for this platform on this server');
    }
    await this.devices.save(signedIn.userId, credential.id, input);
    return { status: 'registered' };
  }

  /** Forgets this device. Asking twice, or for one that is not there, is fine. */
  @Delete()
  @AllowApiToken('read_write')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: pushDeviceRemovedSchema })
  async remove(
    @SignedIn() signedIn: RequestUser,
    @Body({ schema: pushDeviceTokenSchema }) input: PushDeviceToken,
  ): Promise<PushDeviceRemoved> {
    await this.devices.remove(signedIn.userId, input.token);
    return { status: 'removed' };
  }
}
