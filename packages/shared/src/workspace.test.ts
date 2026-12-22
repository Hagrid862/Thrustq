import { describe, expect, it } from 'vitest';
import { projectPrefixSchema, workspaceSlugSchema } from './organization.js';
import {
  createWorkspaceSchema,
  projectPrefixFromName,
  WORKSPACE_SLUG_MAX_LENGTH,
  workspaceSlugFromName,
} from './workspace.js';

describe('workspaceSlugFromName', () => {
  it('makes a valid slug from any name', () => {
    expect(workspaceSlugFromName('Acme')).toBe('acme');
    expect(workspaceSlugFromName('  Acme & Co.  ')).toBe('acme-co');
    expect(workspaceSlugFromName('Café Zürich')).toBe('cafe-zurich');
    expect(workspaceSlugFromName('😀😀')).toBe('workspace');
    expect(workspaceSlugFromName('---')).toBe('workspace');
    const long = workspaceSlugFromName(`${'a'.repeat(39)} b`);
    expect(long).toBe('a'.repeat(39));
    for (const name of ['Acme', 'x', '😀', `${'ab '.repeat(30)}`, 'Sign in', 'API', 'Dev']) {
      const slug = workspaceSlugFromName(name);
      expect(slug.length).toBeLessThanOrEqual(WORKSPACE_SLUG_MAX_LENGTH);
      expect(workspaceSlugSchema.safeParse(slug).success, `${name} → ${slug}`).toBe(true);
    }
  });

  it('never gives a reserved slug', () => {
    expect(workspaceSlugFromName('API')).toBe('api-workspace');
    expect(workspaceSlugFromName('Sign in')).toBe('sign-in-workspace');
    expect(workspaceSlugFromName('Invite')).toBe('invite-workspace');
  });
});

describe('projectPrefixFromName', () => {
  it('takes the first three letters, uppercased', () => {
    expect(projectPrefixFromName('Acme')).toBe('ACM');
    expect(projectPrefixFromName('Ünited 42 labs')).toBe('UNI');
    expect(projectPrefixFromName('Qa')).toBe('QA');
  });

  it('falls back to TRI with fewer than two letters', () => {
    for (const name of ['X', '42', '😀']) expect(projectPrefixFromName(name)).toBe('TRI');
  });

  it('always gives a valid prefix', () => {
    for (const name of ['Acme', 'x', 'été', '1 2 3']) {
      expect(projectPrefixSchema.safeParse(projectPrefixFromName(name)).success).toBe(true);
    }
  });
});

describe('createWorkspaceSchema', () => {
  it('needs a name; slug and prefix are optional', () => {
    expect(createWorkspaceSchema.parse({ name: ' Acme ' })).toEqual({ name: 'Acme' });
    expect(createWorkspaceSchema.safeParse({}).success).toBe(false);
    expect(createWorkspaceSchema.safeParse({ name: 'Acme', slug: 'acme', prefix: 'ACM' }).success).toBe(true);
  });

  it('refuses reserved and malformed slugs, bad prefixes and unknown keys', () => {
    for (const slug of ['api', 'dev', 'sign-in', 'Acme', '-acme', '']) {
      expect(createWorkspaceSchema.safeParse({ name: 'Acme', slug }).success, slug).toBe(false);
    }
    expect(createWorkspaceSchema.safeParse({ name: 'Acme', prefix: 'acm' }).success).toBe(false);
    expect(createWorkspaceSchema.safeParse({ name: 'Acme', role: 'owner' }).success).toBe(false);
  });
});
