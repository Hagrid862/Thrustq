// Runs after `nest build`: generates the OpenAPI document, so the build fails when a schema can't be converted.
// Whether the committed apps/api/openapi.json is up to date is checked by the tests (app.spec.ts).
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { configureApp, openApiDocument } from './app.js';
import { AppModule } from './app.module.js';

// Preview mode builds the module graph without creating providers, so no environment or database is needed.
const app = configureApp(await NestFactory.create(AppModule, { preview: true, logger: ['error'] }));
const document = openApiDocument(app);
await app.close();
console.log(`OpenAPI: ${Object.keys(document.paths).length} paths documented`);
