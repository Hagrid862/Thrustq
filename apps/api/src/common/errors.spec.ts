import { DrizzleQueryError } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { errorForLog } from './errors.js';

describe('errorForLog', () => {
  it('never puts the parameters of a failed query in the log', () => {
    const cause = Object.assign(new Error('connection terminated unexpectedly'), { code: '57P01' });
    const failure = new DrizzleQueryError(
      'insert into "sign_in_request" ("email") values ($1)',
      ['person@example.test'],
      cause,
    );
    const logged = errorForLog(failure);
    expect(logged).not.toContain('person@example.test');
    expect(logged).not.toContain('params');
    expect(logged).toContain('Query failed (57P01): connection terminated unexpectedly');
    expect(logged).toContain('    at ');
  });

  it('does not let a multi-line parameter pass for call frames', () => {
    const cause = Object.assign(new Error('boom'), { code: 'XX000' });
    const failure = new DrizzleQueryError(
      'insert into "comment" ("body") values ($1)',
      ['a\nat noon we meet\n    at x'],
      cause,
    );
    const logged = errorForLog(failure);
    expect(logged).not.toContain('noon');
    expect(logged).not.toContain('at x');
    expect(logged).toContain('    at ');
  });

  it('keeps the stack of any other error, and says something for a thrown non-error', () => {
    expect(errorForLog(new Error('boom'))).toContain('Error: boom');
    expect(errorForLog('plain')).toBe('plain');
  });
});
