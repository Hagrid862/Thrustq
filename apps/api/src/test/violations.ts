import { expect } from 'vitest';

// PostgreSQL error codes that a schema test expects.
export const UNIQUE = '23505';
export const FOREIGN_KEY = '23503';
export const RESTRICT = '23001';
export const CHECK = '23514';
export const NOT_NULL = '23502';

/** Expects PostgreSQL to refuse the statement. Drizzle wraps the driver's error in `cause`. */
export async function expectViolation(work: PromiseLike<unknown>, code: string, constraint?: string) {
  const error = await Promise.resolve(work).then(
    () => {
      throw new Error(`expected ${constraint ?? code} to refuse the statement`);
    },
    (reason: { cause?: unknown }) => reason.cause ?? reason,
  );
  expect(error).toMatchObject(constraint ? { code, constraint } : { code });
}
