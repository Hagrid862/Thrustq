import { Global, Module } from '@nestjs/common';
import { CONFIG, loadConfig } from './config.js';

/** Validates the environment once at start-up, so a bad value stops the server before it listens. */
@Global()
@Module({
  providers: [{ provide: CONFIG, useFactory: () => loadConfig(process.env) }],
  exports: [CONFIG],
})
export class ConfigModule {}
