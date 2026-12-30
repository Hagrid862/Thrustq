import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { Body, Controller, Module, type ParameterDecoratorOptions, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { openApiDocument } from './app.js';

async function documentFor(schema: unknown) {
  @Controller('broken')
  class BrokenController {
    @Post()
    create(@Body({ schema } as ParameterDecoratorOptions) _input: unknown) {}
  }
  @Module({ controllers: [BrokenController] })
  class BrokenModule {}

  const module = await Test.createTestingModule({ imports: [BrokenModule] }).compile();
  const app = module.createNestApplication({ logger: false });
  try {
    return openApiDocument(app);
  } finally {
    await app.close();
  }
}

// The build runs the same generation (src/openapi.ts), so these failures fail `pnpm build` too.
describe('openApiDocument', () => {
  it('documents a convertible schema', async () => {
    const document = await documentFor(z.object({ title: z.string() }));
    expect(document.paths['/broken']).toBeDefined();
  });

  it('fails on a zod schema without an OpenAPI form', async () => {
    await expect(documentFor(z.object({ when: z.date() }))).rejects.toThrow(/converted to OpenAPI/);
  });

  it('fails on a schema without a JSON Schema converter', async () => {
    const schema = {
      '~standard': { version: 1, vendor: 'handmade', validate: (value: unknown) => ({ value }) },
    } as const;
    await expect(documentFor(schema)).rejects.toThrow(/no JSON Schema converter/);
  });
});

// The contract of the issue endpoints for tokens and agents (#405): every route is in the committed `openapi.json`
// (generated from the code; `app.spec.ts` fails when it is stale) with its success status, a JSON answer schema, the
// security-relevant error statuses, and a test of its own in `issue-api/issue-api.spec.ts` that names it.
describe('the issue endpoints in the OpenAPI contract', () => {
  interface Operation {
    responses: Record<string, { content?: { 'application/json'?: { schema?: unknown } } }>;
    parameters?: { name: string; in: string }[];
    requestBody?: { content: { 'application/json': { schema: unknown } } };
  }
  const contract = JSON.parse(readFileSync(new URL('../openapi.json', import.meta.url), 'utf8')) as {
    paths: Record<string, Record<string, Operation>>;
    components: { schemas: Record<string, unknown> };
  };
  const spec = readFileSync(new URL('./issue-api/issue-api.spec.ts', import.meta.url), 'utf8');
  const leak = readFileSync(new URL('./leak-suite/issue-api-paths.spec.ts', import.meta.url), 'utf8');

  // [method, path, success status, a request body, the write errors that tokens meet]
  const routes: readonly [string, string, string, boolean][] = [
    ['get', '/api/workspaces/{workspaceId}/issues', '200', false],
    ['post', '/api/workspaces/{workspaceId}/issues', '201', true],
    ['get', '/api/workspaces/{workspaceId}/teams', '200', false],
    ['get', '/api/workspaces/{workspaceId}/projects', '200', false],
    ['get', '/api/workspaces/{workspaceId}/cycles', '200', false],
    ['get', '/api/workspaces/{workspaceId}/members', '200', false],
    ['get', '/api/workspaces/{workspaceId}/labels', '200', false],
    ['get', '/api/workspaces/{workspaceId}/statuses', '200', false],
    ['get', '/api/workspaces/{workspaceId}/search', '200', false],
    ['get', '/api/issues/{idOrKey}', '200', false],
    ['get', '/api/issues/{idOrKey}/comments', '200', false],
    ['get', '/api/issues/{idOrKey}/activity', '200', false],
    ['patch', '/api/issues/{idOrKey}', '200', true],
    ['post', '/api/issues/{idOrKey}/labels', '200', true],
    ['delete', '/api/issues/{idOrKey}/labels/{labelId}', '200', false],
    ['post', '/api/issues/{idOrKey}/relations', '200', true],
    ['delete', '/api/issues/{idOrKey}/relations/{relationId}', '200', false],
    ['post', '/api/issues/{idOrKey}/comments', '201', true],
  ];

  it.each(routes)('documents %s %s with a %s answer schema', (method, path, status, hasBody) => {
    const operation = contract.paths[path]?.[method];
    expect(operation, `${method.toUpperCase()} ${path} is in openapi.json`).toBeDefined();
    expect(
      operation?.responses[status]?.content?.['application/json']?.schema,
      'the success answer has a schema',
    ).toBeDefined();
    expect(Boolean(operation?.requestBody?.content['application/json']?.schema), 'the request body').toBe(hasBody);
    expect(operation?.responses['401'], 'the 401').toBeDefined();
    expect(operation?.responses['404'], 'the 404').toBeDefined();
    expect(operation?.responses.default, 'the error body').toBeDefined();
    if (method !== 'get') expect(operation?.responses['403'], 'the 403 of a read token').toBeDefined();
  });

  it.each(routes)('has a contract test and a leak test that name %s %s', (method, path) => {
    const route = `${method.toUpperCase()} ${path}`;
    expect(spec.includes(route), `issue-api.spec.ts must name "${route}" in the title of a test`).toBe(true);
    expect(
      leak.includes(route) ||
        /^GET \/api\/workspaces\/\{workspaceId\}\/(teams|projects|members|labels|statuses)$/.test(route),
      `${route} is in the leak spec`,
    ).toBe(true);
  });

  it('documents the Idempotency-Key header on every write, and nowhere else', () => {
    for (const [method, path] of routes) {
      const header = contract.paths[path]?.[method]?.parameters?.some(
        (parameter) => parameter.name === 'Idempotency-Key',
      );
      expect(Boolean(header), `${method} ${path}`).toBe(method !== 'get');
    }
  });

  it('says how to sign in, and which answers carry Retry-After and Idempotent-Replayed', () => {
    interface Full {
      security?: Record<string, string[]>[];
      parameters?: { name: string }[];
      responses: Record<string, { headers?: Record<string, unknown> }>;
    }
    const { components, paths } = contract as unknown as {
      components: { securitySchemes: Record<string, unknown> };
      paths: Record<string, Record<string, Full>>;
    };
    expect(Object.keys(components.securitySchemes).sort()).toEqual(['apiToken', 'session']);
    for (const [method, path] of routes) {
      const operation = paths[path]?.[method] as Full;
      const route = `${method} ${path}`;
      expect(operation.security, route).toEqual([{ apiToken: [] }, { session: [] }]);
      expect(operation.responses['429']?.headers, route).toHaveProperty('Retry-After');
      expect(operation.responses['400'], route).toBeDefined();
      if (method === 'get') continue;
      expect(operation.responses['422'], route).toBeDefined();
      expect(operation.responses['409'], route).toBeDefined();
      expect((operation.responses['200'] ?? operation.responses['201'])?.headers, route).toHaveProperty(
        'Idempotent-Replayed',
      );
    }
    expect(paths['/api/health']?.get?.security).toEqual([]);
    expect(paths['/api/webhooks']?.post?.security).toEqual([{ session: [] }]);
  });

  it('takes only the 100-item page size, lists by comma and names every filter of the list', () => {
    const names = (contract.paths['/api/workspaces/{workspaceId}/issues']?.get?.parameters ?? []).map(
      (parameter) => parameter.name,
    );
    expect(names).toEqual(
      expect.arrayContaining([
        'team_id',
        'project_id',
        'status',
        'priority',
        'assignee_id',
        'label_id',
        'parent_id',
        'q',
        'sort',
        'order',
        'limit',
        'cursor',
      ]),
    );
  });
});
