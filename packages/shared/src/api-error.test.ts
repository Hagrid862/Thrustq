import { describe, expect, it } from 'vitest';
import { apiErrorSchema } from './api-error.js';

describe('apiErrorSchema', () => {
  it('accepts a validation error with issues', () => {
    const error = {
      code: 'validation_failed',
      message: 'The request is not valid',
      issues: [{ path: ['title'], message: 'Too short' }],
      requestId: 'abc',
    };
    expect(apiErrorSchema.parse(error)).toEqual(error);
  });

  it('rejects an unknown code', () => {
    expect(apiErrorSchema.safeParse({ code: 'teapot', message: '', requestId: 'abc' }).success).toBe(false);
  });
});
