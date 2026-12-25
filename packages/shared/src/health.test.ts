import { describe, expect, it } from 'vitest';
import { healthSchema } from './health.js';

describe('healthSchema', () => {
  it('accepts a healthy response', () => {
    const health = { status: 'ok', database: 'ok', migrations: 'current' };
    expect(healthSchema.parse(health)).toEqual(health);
  });

  it('requires a known migration state', () => {
    expect(healthSchema.safeParse({ status: 'ok', database: 'ok' }).success).toBe(false);
    expect(healthSchema.safeParse({ status: 'ok', database: 'ok', migrations: '0001' }).success).toBe(false);
  });

  it('rejects an unknown database state', () => {
    expect(healthSchema.safeParse({ status: 'ok', database: 'down', migrations: 'current' }).success).toBe(false);
  });
});
