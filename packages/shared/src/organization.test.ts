import { describe, expect, it } from 'vitest';
import { nameSchema, projectPrefixSchema, RESERVED_WORKSPACE_SLUGS, workspaceSlugSchema } from './organization.js';

describe('nameSchema', () => {
  it('trims, and counts the length after trimming', () => {
    expect(nameSchema.parse(`  ${'a'.repeat(80)}  `)).toBe('a'.repeat(80));
    expect(nameSchema.safeParse(' \t\n ').success).toBe(false);
    expect(nameSchema.safeParse('a'.repeat(81)).success).toBe(false);
  });

  it('counts code points, as the database does', () => {
    expect(nameSchema.safeParse('😀'.repeat(80)).success).toBe(true);
    expect(nameSchema.safeParse('😀'.repeat(81)).success).toBe(false);
  });

  it('refuses U+0000 and lone surrogates', () => {
    for (const name of ['a\u0000b', 'a\ud800', '\udc00a']) expect(nameSchema.safeParse(name).success).toBe(false);
  });
});

describe('projectPrefixSchema', () => {
  it('takes 2 to 5 uppercase letters', () => {
    for (const prefix of ['AB', 'WEB', 'ABCDE']) expect(projectPrefixSchema.safeParse(prefix).success).toBe(true);
    for (const prefix of ['A', 'ABCDEF', 'web', 'WE1', ' WEB']) {
      expect(projectPrefixSchema.safeParse(prefix).success).toBe(false);
    }
  });
});

describe('workspaceSlugSchema', () => {
  it('takes 2 to 40 lowercase letters, digits and hyphens, not starting with a hyphen', () => {
    for (const slug of ['a', '7', 'ab', 'acme-2', 'a'.repeat(40)])
      expect(workspaceSlugSchema.safeParse(slug).success).toBe(true);
    for (const slug of ['', '-', '-acme', 'Acme', 'a b', 'a'.repeat(41)]) {
      expect(workspaceSlugSchema.safeParse(slug).success).toBe(false);
    }
  });

  it.each(['api', 'dev', 'invite', 'sign-in', 'unsubscribe', '_next'])('refuses %s, which the web app uses', (slug) => {
    expect(RESERVED_WORKSPACE_SLUGS).toContain(slug);
    expect(workspaceSlugSchema.safeParse(slug).success).toBe(false);
  });
});
