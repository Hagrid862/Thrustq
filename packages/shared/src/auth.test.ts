import { describe, expect, it } from 'vitest';
import { emailSchema, redirectPathSchema, signInRequestSchema } from './auth.js';

describe('emailSchema', () => {
  it('trims and lowercases, like user.email is stored', () => {
    expect(emailSchema.parse('  Person@Example.COM\n')).toBe('person@example.com');
  });

  it.each(['', 'person', 'person@', '@example.com', `${'a'.repeat(250)}@example.com`])('refuses %j', (value) => {
    expect(emailSchema.safeParse(value).success).toBe(false);
  });
});

describe('redirectPathSchema', () => {
  it.each(['/', '/invite/abc', '/acme/issue/WEB-42?tab=activity#c1'])('accepts %s', (path) => {
    expect(redirectPathSchema.parse(path)).toBe(path);
  });

  it.each([
    'invite/abc',
    'https://evil.test/',
    '//evil.test/',
    '/\\evil.test',
    '/a\\b',
    '/a b',
    '/a\nb',
    `/${'a'.repeat(2048)}`,
  ])('refuses %j', (path) => {
    expect(redirectPathSchema.safeParse(path).success).toBe(false);
  });
});

describe('signInRequestSchema', () => {
  it('needs an email and makes the redirect optional', () => {
    expect(signInRequestSchema.parse({ email: 'a@example.com' })).toEqual({ email: 'a@example.com' });
    expect(signInRequestSchema.safeParse({ redirectPath: '/' }).success).toBe(false);
  });
});
