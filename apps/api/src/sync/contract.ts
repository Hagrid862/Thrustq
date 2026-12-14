import {
  mutationRegistry,
  pullRequestSchema,
  pullResponseSchema,
  pushRequestSchema,
  pushResponseSchema,
} from '@thrustq/shared';
import { z } from 'zod';

const toOpenApi = (schema: z.ZodType, io: 'input' | 'output') =>
  // Throws on a schema without an OpenAPI form (a transform, a date), so `pnpm build` fails instead.
  z.toJSONSchema(schema, { target: 'openapi-3.0', io, unrepresentable: 'throw' }) as never;

/**
 * The sync protocol's messages and every mutation's arguments and result, as named components of the OpenAPI
 * document (docs/architecture/sync-protocol.md). `POST /api/sync/push` refers to its two messages by name
 * and `POST /api/sync/pull` to theirs (`openApiDocument` swaps a body schema equal to a component for a `$ref`). A push carries
 * `args` as an open object, so the mutation components are the only place the contract describes each mutation.
 */
export function syncSchemaComponents(): Record<string, never> {
  const components: Record<string, never> = {
    SyncPullRequest: toOpenApi(pullRequestSchema, 'input'),
    SyncPullResponse: toOpenApi(pullResponseSchema, 'output'),
    SyncPushRequest: toOpenApi(pushRequestSchema, 'input'),
    SyncPushResponse: toOpenApi(pushResponseSchema, 'output'),
  };
  for (const { name, args, result } of mutationRegistry.definitions) {
    components[`SyncMutationArgs.${name}`] = toOpenApi(args, 'input');
    components[`SyncMutationResult.${name}`] = toOpenApi(result, 'output');
  }
  return components;
}
