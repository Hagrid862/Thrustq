import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { configureApp, createLogger } from './app.js';
import { AppModule } from './app.module.js';
import { loadConfig } from './config/config.js';
import { initMonitoring } from './monitoring/monitoring.js';

// Validated before anything starts, so a bad environment stops here with a list of what's wrong.
const config = loadConfig(process.env);
// Before the app starts, so a crash while starting is reported too.
initMonitoring(config);
const app = configureApp(await NestFactory.create(AppModule, { logger: createLogger(config) }));
// No host given, so Node listens on IPv4 and IPv6. Railway's private network needs IPv6.
await app.listen(config.PORT);
