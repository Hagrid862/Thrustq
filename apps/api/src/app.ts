import type { IncomingMessage } from 'node:http';
import { isDeepStrictEqual } from 'node:util';
import { ConsoleLogger, type INestApplication, type LogLevel } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import { apiErrorSchema, ISSUE_API_BODY_BYTES, SYNC_LIMITS } from '@thrustq/shared';
import type { Request } from 'express';
import { z } from 'zod';
import { requestContext } from './common/request-context.js';
import { securityHeaders } from './common/security-headers.js';
import { CONFIG, type Config } from './config/config.js';
import { syncSchemaComponents } from './sync/contract.js';

/** The JSON body limit of every route outside `/api/sync/`: Express's default. */
export const DEFAULT_JSON_LIMIT = 100 * 1024;

/**
 * A JSON body sent to a sync route (`/api/sync/…`), which takes up to the protocol's limit. The path is compared
 * without case, as Express routes it. The parser types its argument as Node's request; Express has made it its own by
 * then.
 */
function isSyncJson(incoming: IncomingMessage): boolean {
  const request = incoming as Request;
  return request.path.toLowerCase().startsWith('/api/sync/') && Boolean(request.is('application/json'));
}

/**
 * A JSON body sent to a route that writes an issue or a comment (`POST` or `PATCH` on `/api/issues/…` or
 * `/api/workspaces/{id}/issues`). A description or a comment is up to 100,000 characters, which is over the default
 * limit once it is escaped, so these routes take up to `ISSUE_API_BODY_BYTES` (1 MB). Nothing else does.
 */
function isIssueWriteJson(incoming: IncomingMessage): boolean {
  const request = incoming as Request;
  if (request.method !== 'POST' && request.method !== 'PATCH') return false;
  const path = request.path.toLowerCase();
  return (
    (path.startsWith('/api/issues/') || /^\/api\/workspaces\/[^/]+\/issues\/?$/.test(path)) &&
    Boolean(request.is('application/json'))
  );
}

/** Settings shared by the server and the tests. */
export function configureApp(app: INestApplication) {
  // Every route is under /api: the web app forwards /api/* here, so there is no CORS.
  app.setGlobalPrefix('api');
  // The framework's own fingerprint header says nothing the person needs.
  (app as NestExpressApplication).disable('x-powered-by');
  app.use(requestContext);
  // Before routing, so errors and 404s carry the headers too. HSTS only when the app is served over https.
  app.use(
    securityHeaders({
      hsts: () => new URL(app.get<Pick<Config, 'PUBLIC_APP_URL'>>(CONFIG).PUBLIC_APP_URL).protocol === 'https:',
    }),
  );
  // Three JSON parsers, all registered before Nest's own, which they then replace. The first reads only the sync
  // routes, up to the protocol's limit (4 MB, sync-protocol.md "Push request"). The second reads only the routes that
  // write an issue or a comment, up to 1 MB (`ISSUE_API_BODY_BYTES`). The third reads every other route with the
  // default limit (100 kB), so the routes before sign-in don't parse large bodies; each skips a body one before it
  // already read. Over a limit the answer is `400 bad_request` (`common/errors.ts`).
  const express = app as NestExpressApplication;
  // biome-ignore lint/correctness/useHookAtTopLevel: a Nest method, not a React hook.
  express.useBodyParser('json', { limit: SYNC_LIMITS.requestBytes, type: isSyncJson });
  // biome-ignore lint/correctness/useHookAtTopLevel: a Nest method, not a React hook.
  express.useBodyParser('json', { limit: ISSUE_API_BODY_BYTES, type: isIssueWriteJson });
  // biome-ignore lint/correctness/useHookAtTopLevel: a Nest method, not a React hook.
  express.useBodyParser('json', { limit: DEFAULT_JSON_LIMIT });
  app.enableShutdownHooks();
  return app;
}

const logLevels: Record<Config['LOG_LEVEL'], LogLevel[]> = {
  debug: ['fatal', 'error', 'warn', 'log', 'debug'],
  info: ['fatal', 'error', 'warn', 'log'],
  warn: ['fatal', 'error', 'warn'],
  error: ['fatal', 'error'],
};

/** JSON lines in production, for the host's log search; readable lines locally. */
export function createLogger(config: Pick<Config, 'NODE_ENV' | 'LOG_LEVEL'>) {
  return new ConsoleLogger({ json: config.NODE_ENV === 'production', logLevels: logLevels[config.LOG_LEVEL] });
}

/**
 * Fails instead of leaving a schema out of the contract (ADR 0003). `@nestjs/swagger` skips some schemas it can't
 * convert with only a warning; this converter turns that into an error.
 */
function strictConverter(schema: unknown, { schemaType }: { schemaType: 'input' | 'output' }) {
  const standard = (schema as { '~standard'?: { vendor?: string; jsonSchema?: Record<string, unknown> } })['~standard'];
  const convert = standard?.jsonSchema?.[schemaType];
  if (typeof convert !== 'function') {
    throw new Error(`A "${standard?.vendor}" schema has no JSON Schema converter, so it can't be documented`);
  }
  try {
    convert({ target: 'openapi-3.0' });
  } catch (error) {
    throw new Error(`A schema can't be converted to OpenAPI: ${error instanceof Error ? error.message : error}`, {
      cause: error,
    });
  }
  // Convertible: let @nestjs/swagger do the conversion and the $defs bookkeeping.
  return undefined;
}

const errorContent = { 'application/json': { schema: { $ref: '#/components/schemas/ApiError' } } };
const errorResponse = { description: 'Error. Every error has this body.', content: errorContent };
const isErrorStatus = (status: string) => /^[45]\d\d$/.test(status);

export function openApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder().setTitle('Thrustq API').setVersion('0').build();
  const document = SwaggerModule.createDocument(app, config, { standardSchemaConverter: strictConverter });
  document.components = {
    ...document.components,
    schemas: {
      ...document.components?.schemas,
      ApiError: z.toJSONSchema(apiErrorSchema, { target: 'openapi-3.0' }) as never,
      ...syncSchemaComponents(),
    },
  };
  const named = Object.entries(document.components.schemas ?? {});
  /** A body schema that is exactly a named component (the sync messages) becomes a `$ref` to it. */
  const refNamed = (content: unknown) => {
    for (const media of Object.values((content ?? {}) as Record<string, { schema?: unknown }>)) {
      const match = named.find(([, schema]) => isDeepStrictEqual(schema, media.schema));
      if (match) media.schema = { $ref: `#/components/schemas/${match[0]}` };
    }
  };
  for (const path of Object.values(document.paths)) {
    for (const operation of Object.values(path)) {
      if (operation && typeof operation === 'object' && 'responses' in operation) {
        if ('requestBody' in operation) refNamed((operation.requestBody as { content?: unknown }).content);
        const responses = operation.responses as Record<string, { content?: unknown }>;
        for (const response of Object.values(responses)) refNamed(response.content);
        // The error filter answers every error with ApiError, so a declared error status gets that body too.
        for (const [status, response] of Object.entries(responses)) {
          if (isErrorStatus(status)) response.content ??= errorContent;
        }
        responses.default ??= errorResponse;
      }
    }
  }
  return document;
}
