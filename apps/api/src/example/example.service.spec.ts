import { ConflictException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { ExampleService, MAX_EXAMPLES } from './example.service.js';

describe('ExampleService', () => {
  it('stops keeping examples at a cap, so a signed-in person cannot fill the memory of the process', () => {
    const service = new ExampleService();
    // Two examples come with it.
    for (let created = 2; created < MAX_EXAMPLES; created++) service.create({ title: 'x', status: 'todo' });
    expect(() => service.create({ title: 'one too many', status: 'todo' })).toThrow(ConflictException);
  });
});
