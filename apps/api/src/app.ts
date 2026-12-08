import { isDeepStrictEqual } from 'node:util';
import { ConsoleLogger, type INestApplication, type LogLevel } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import { apiErrorSchema, SYNC_LIMITS } from '@thrustq/shared';
import { z } from 'zod';
import { requestContext } from './common/request-context.js';
import type { Config } from './config/config.js';
import { syncSchemaComponents } from './sync/contract.js';

/** Settings shared by the server and the tests. */
export function configureApp(app: INestApplication) {
  // Every route is under /api: the web app forwards /api/* here, so there is no CORS.
  app.setGlobalPrefix('api');
  app.use(requestContext);
  // Registered before Nest's own JSON parser, which it then replaces. The sync protocol's limit (4 MB) is the largest
  // body any route takes; a larger one is answered `400 bad_request`.
  // biome-ignore lint/correctness/useHookAtTopLevel: a Nest method, not a React hook.
  (app as NestExpressApplication).useBodyParser('json', { limit: SYNC_LIMITS.requestBytes });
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
