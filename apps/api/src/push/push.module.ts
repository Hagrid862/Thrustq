import { Module } from '@nestjs/common';
import { ClockModule } from '../common/clock.js';
import { CONFIG } from '../config/config.js';
import { PushController } from './push.controller.js';
import { createPushSender, PUSH_SEND, PushDelivery } from './push-delivery.js';
import { configuredVapidKeys, VAPID_KEYS } from './push-keys.js';
import { PushSubscriptions } from './push-subscriptions.js';

/** Web push (#704): the routes that turn it on and off, and the job that sends. Off without VAPID keys. */
@Module({
  imports: [ClockModule],
  controllers: [PushController],
  providers: [
    PushSubscriptions,
    PushDelivery,
    { provide: VAPID_KEYS, inject: [CONFIG], useFactory: configuredVapidKeys },
    { provide: PUSH_SEND, inject: [CONFIG], useFactory: createPushSender },
  ],
})
export class PushModule {}
