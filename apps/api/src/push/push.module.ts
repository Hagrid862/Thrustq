import { Module } from '@nestjs/common';
import { ClockModule } from '../common/clock.js';
import { CONFIG } from '../config/config.js';
import { createNativePush, NATIVE_PUSH } from './native-push.js';
import { PushController } from './push.controller.js';
import { createPushSender, PUSH_SEND, PushDelivery } from './push-delivery.js';
import { PushDeviceController } from './push-device.controller.js';
import { PushDevices } from './push-devices.js';
import { configuredVapidKeys, VAPID_KEYS } from './push-keys.js';
import { PushSubscriptions } from './push-subscriptions.js';

/** Web push (#704) and push to the mobile app: the routes that turn it on and off, and the job that sends both. Off without keys. */
@Module({
  imports: [ClockModule],
  controllers: [PushController, PushDeviceController],
  providers: [
    PushSubscriptions,
    PushDevices,
    { provide: NATIVE_PUSH, inject: [CONFIG], useFactory: createNativePush },
    PushDelivery,
    { provide: VAPID_KEYS, inject: [CONFIG], useFactory: configuredVapidKeys },
    { provide: PUSH_SEND, inject: [CONFIG], useFactory: createPushSender },
  ],
})
export class PushModule {}
