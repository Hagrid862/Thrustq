import { describe, expect, it } from 'vitest';
import { healthSchema } from './health.js';

describe('healthSchema', () => {
  it('accepts a healthy response', () => {
    expect(healthSchema.parse({ status: 'ok', database: 'ok' })).toEqual({ status: 'ok', database: 'ok' });
  });

  it('rejects an unknown database state', () => {
    expect(healthSchema.safeParse({ status: 'ok', database: 'down' }).success).toBe(false);
  });
});
