import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { CreateExample, Example } from '@thrustq/shared';

/**
 * The most examples `create` keeps. The route is open to every signed-in person and the map lives as long as the
 * process, so without a cap one member could fill the API's memory (security review, #223).
 */
export const MAX_EXAMPLES = 1000;

/** In memory until the database has tables. `visible: false` stands in for a private project the caller isn't in. */
@Injectable()
export class ExampleService {
  private readonly examples = new Map<string, Example & { visible: boolean }>([
    [
      '0193c3a0-0000-7000-8000-000000000001',
      { id: '0193c3a0-0000-7000-8000-000000000001', title: 'Visible example', status: 'todo', visible: true },
    ],
    [
      '0193c3a0-0000-7000-8000-000000000002',
      { id: '0193c3a0-0000-7000-8000-000000000002', title: 'Hidden example', status: 'todo', visible: false },
    ],
  ]);

  find(id: string): Example {
    const example = this.examples.get(id);
    // Missing and not visible must look the same to the caller.
    if (!example?.visible) throw new NotFoundException();
    const { visible: _, ...rest } = example;
    return rest;
  }

  create(input: CreateExample): Example {
    if (this.examples.size >= MAX_EXAMPLES) throw new ConflictException('There are too many examples');
    const example = { id: randomUUID(), ...input };
    this.examples.set(example.id, { ...example, visible: true });
    return example;
  }
}
