import { describe, expect, it } from 'vitest';
import {
  nameSchema,
  personNameSchema,
  projectPrefixSchema,
  RESERVED_WORKSPACE_SLUGS,
  workspaceSlugSchema,
} from './organization.js';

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

describe('personNameSchema', () => {
  it('takes a name with something to see, trimmed, in any script, with emoji and joiners between letters', () => {
    expect(personNameSchema.parse('  Ada Lovelace ')).toBe('Ada Lovelace');
    // A zero-width joiner inside an emoji and a non-joiner inside a Persian word are part of the name.
    for (const name of ['Łukasz', '李', 'محمد', 'می\u200cخوام', '👩\u200d💻', '7', '.']) {
      expect(personNameSchema.safeParse(name).success, name).toBe(true);
    }
  });

  it('refuses a name of invisible characters, which would show the person as blank', () => {
    const invisible = [
      '\u200b',
      '\u200b\u200c\u200d',
      '\u2060',
      '\u00ad',
      '\u3164',
      '\u115f\u1160',
      '\u2800',
      '\ufe0f',
    ];
    for (const name of [...invisible, ' \u200b ', '\u200b \u200b', '\u0301']) {
      expect(personNameSchema.safeParse(name).success, JSON.stringify(name)).toBe(false);
    }
  });

  it('refuses a direction control anywhere in the name', () => {
    for (const code of [
      0x061c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069,
    ]) {
      const name = `Ada${String.fromCodePoint(code)}Lovelace`;
      expect(personNameSchema.safeParse(name).success, code.toString(16)).toBe(false);
    }
  });

  it('refuses a second line and other control characters', () => {
    for (const name of ['Ada\nLovelace', 'Ada\tLovelace', 'Ada\u2028Lovelace', 'Ada\u0085Lovelace']) {
      expect(personNameSchema.safeParse(name).success, JSON.stringify(name)).toBe(false);
    }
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
