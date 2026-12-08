import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { configureApp } from './app.js';
import { AppModule } from './app.module.js';

const app = configureApp(await NestFactory.create(AppModule));
// No host given, so Node listens on IPv4 and IPv6. Railway's private network needs IPv6.
await app.listen(process.env.PORT ?? 3001);
