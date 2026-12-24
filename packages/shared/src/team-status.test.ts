import { describe, expect, it } from 'vitest';
import { teamStatusNameSchema } from './team-status.js';

describe('a status name', () => {
  it('is refused when the database cannot store it', () => {
    for (const name of ['a\u0000b', 'a\ud800b']) expect(teamStatusNameSchema.safeParse(name).success).toBe(false);
  });

  it('counts code points, as the database does', () => {
    expect(teamStatusNameSchema.parse(` ${'🚀'.repeat(40)} `)).toBe('🚀'.repeat(40));
    expect(teamStatusNameSchema.safeParse('🚀'.repeat(41)).success).toBe(false);
  });
});
