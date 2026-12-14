import 'reflect-metadata';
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
