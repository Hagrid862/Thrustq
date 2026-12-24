import type { IncomingMessage } from 'node:http';
import { isDeepStrictEqual } from 'node:util';
import { ConsoleLogger, type INestApplication, type LogLevel } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import {
  apiErrorSchema,
  GITHUB_WEBHOOK_MAX_BYTES,
  ISSUE_API_BODY_BYTES,
  PICTURE_MAX_BYTES,
  PICTURE_TYPES,
  SYNC_LIMITS,
} from '@thrustq/shared';
import type { NextFunction, Request, Response } from 'express';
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
 * The routes whose body holds a long text: a description, a comment, a document, a template with its sub-issues. A text
 * is up to 100,000 characters, which is over the default limit once it is escaped.
 */
const LONG_TEXT_ROUTES: readonly RegExp[] = [
  /^\/api\/issues\//,
  /^\/api\/workspaces\/[^/]+\/(issues|documents|templates|initiatives)\/?$/,
  /^\/api\/(projects|milestones|project-updates|project-update-comments)\//,
  /^\/api\/(initiatives|initiative-updates|documents|document-comments|templates|cycles)\//,
];

/**
 * A JSON body sent to a route that writes such a text (`LONG_TEXT_ROUTES`): these take up to `ISSUE_API_BODY_BYTES`
 * (1 MB). Nothing else does.
 */
function isLongTextJson(incoming: IncomingMessage): boolean {
  const request = incoming as Request;
  if (!['POST', 'PATCH', 'PUT'].includes(request.method)) return false;
  const path = request.path.toLowerCase();
  return LONG_TEXT_ROUTES.some((route) => route.test(path)) && Boolean(request.is('application/json'));
}

/**
 * `POST /api/mcp` reads its own body, after the guards have let the caller in (`mcp/mcp.controller.ts`): no parser
 * here may read it first.
 */
function isMcp(request: Request): boolean {
  return /^\/api\/mcp\/?$/i.test(request.path);
}

/** Every other JSON body, and every other form body: what the default parsers read. */
function isDefaultBody(type: 'application/json' | 'application/x-www-form-urlencoded') {
  return (incoming: IncomingMessage): boolean => {
    const request = incoming as Request;
    return !isMcp(request) && Boolean(request.is(type));
  };
}

/** A picture sent to a route that takes one (#700): `PUT` of the person's avatar or a workspace's logo. */
function isPictureUpload(incoming: IncomingMessage): boolean {
  const request = incoming as Request;
  return (
    request.method === 'PUT' &&
    /^\/api\/(me\/avatar|workspaces\/[^/]+\/logo)\/?$/i.test(request.path) &&
    Boolean(request.is([...PICTURE_TYPES]))
  );
}

/** A delivery from GitHub, GitLab or Sentry: read as bytes, because a signature is over them. */
function isSignedDelivery(incoming: IncomingMessage): boolean {
  const request = incoming as Request;
  return (
    request.method === 'POST' && /^\/api\/integrations\/(github|gitlab|sentry)\/[^/]+\/webhook\/?$/i.test(request.path)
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
  // The hosted MCP server is stateless: no stream to open with `GET`, no session to end with `DELETE`.
  app.use((request: Request, response: Response, next: NextFunction) => {
    if (!isMcp(request) || (request.method !== 'GET' && request.method !== 'DELETE')) return next();
    response
      .status(405)
      .set('Allow', 'POST')
      .json({ code: 'bad_request', message: 'Send messages with POST', requestId: response.locals.requestId });
  });
  // The integrations' deliveries first, whatever their content type, so no JSON parser reads them.
  // biome-ignore lint/correctness/useHookAtTopLevel: a Nest method, not a React hook.
  (app as NestExpressApplication).useBodyParser('raw', { limit: GITHUB_WEBHOOK_MAX_BYTES, type: isSignedDelivery });
  // Three JSON parsers, all registered before Nest's own, which they then replace. The first reads only the sync
  // routes, up to the protocol's limit (4 MB, sync-protocol.md "Push request"). The second reads only the routes that
  // write a long text, up to 1 MB (`ISSUE_API_BODY_BYTES`). The third reads every other route with the
  // default limit (100 kB), so the routes before sign-in don't parse large bodies; each skips a body one before it
  // already read. Over a limit the answer is `400 bad_request` (`common/errors.ts`).
  const express = app as NestExpressApplication;
  // biome-ignore lint/correctness/useHookAtTopLevel: a Nest method, not a React hook.
  express.useBodyParser('json', { limit: SYNC_LIMITS.requestBytes, type: isSyncJson });
  // biome-ignore lint/correctness/useHookAtTopLevel: a Nest method, not a React hook.
  express.useBodyParser('json', { limit: ISSUE_API_BODY_BYTES, type: isLongTextJson });
  // biome-ignore lint/correctness/useHookAtTopLevel: a Nest method, not a React hook.
  express.useBodyParser('json', { limit: DEFAULT_JSON_LIMIT, type: isDefaultBody('application/json') });
  // Nest's own form parser would read every path; registered here it is replaced, and keeps to the same rule.
  // biome-ignore lint/correctness/useHookAtTopLevel: a Nest method, not a React hook.
  express.useBodyParser('urlencoded', { extended: true, type: isDefaultBody('application/x-www-form-urlencoded') });
  // Pictures arrive as their own bytes, on the two upload routes only.
  // biome-ignore lint/correctness/useHookAtTopLevel: a Nest method, not a React hook.
  express.useBodyParser('raw', { limit: PICTURE_MAX_BYTES, type: isPictureUpload });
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

interface ResponseEntry {
  description: string;
  content?: unknown;
  headers?: Record<string, { description: string; schema: { type: string } }>;
}

interface ContractOperation {
  security?: Record<string, string[]>[];
  parameters?: { name: string; in: string }[];
  requestBody?: unknown;
}

const retryAfterHeader = { description: 'Seconds to wait before the next try', schema: { type: 'integer' } };
const replayedHeader = {
  description: '`true` when this is the stored result of an earlier request with the same `Idempotency-Key`',
  schema: { type: 'string' },
};

/** What holds for every route of a kind, so no controller has to say it: who may call it and what the guards answer. */
function completeResponses(operation: ContractOperation, responses: Record<string, ResponseEntry>) {
  if (operation.security?.some((requirement) => 'public' in requirement)) {
    operation.security = [];
  } else {
    operation.security ??= [{ session: [] }];
    responses['401'] ??= { description: 'Not signed in, or the token is unknown, revoked or expired' };
    responses['429'] ??= { description: 'Too many requests by this person. `Retry-After` says when.' };
  }
  const parameters = operation.parameters ?? [];
  if (operation.requestBody || parameters.some((parameter) => parameter.in !== 'header')) {
    responses['400'] ??= { description: 'The request is not valid' };
  }
  if (responses['429']) responses['429'].headers = { 'Retry-After': retryAfterHeader };
  if (parameters.some((parameter) => parameter.name === 'Idempotency-Key')) {
    // A success is replayed, and so is a refusal by a rule of the data.
    for (const [status, response] of Object.entries(responses)) {
      if (/^(2\d\d|400|403|404|409)$/.test(status)) response.headers = { 'Idempotent-Replayed': replayedHeader };
    }
  }
}

export function openApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Thrustq API')
    .setVersion('0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        // Swagger's default is JWT, which these are not.
        bearerFormat: 'personal access token',
        description: 'A personal access token (`tq_pat_…`). A route that writes needs a "Read and write" one.',
      },
      'apiToken',
    )
    .addCookieAuth(
      '__Host-thrustq_session',
      {
        type: 'apiKey',
        in: 'cookie',
        description: 'The session of the web app (`thrustq_session` over plain http, on your own machine)',
      },
      'session',
    )
    .build();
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
        const responses = operation.responses as Record<string, ResponseEntry>;
        completeResponses(operation as ContractOperation, responses);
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
