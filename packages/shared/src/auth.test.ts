import { describe, expect, it } from 'vitest';
import { emailSchema, redirectPathSchema, signInConfirmSchema, signInRequestSchema } from './auth.js';

describe('emailSchema', () => {
  it('trims and lowercases, like user.email is stored', () => {
    expect(emailSchema.parse('  Person@Example.COM\n')).toBe('person@example.com');
  });

  it.each(['', 'person', 'person@', '@example.com', `${'a'.repeat(250)}@example.com`])('refuses %j', (value) => {
    expect(emailSchema.safeParse(value).success).toBe(false);
  });
});

describe('redirectPathSchema', () => {
  it.each([
    '/',
    '/invite/abc',
    '/acme/issue/WEB-42?tab=activity#c1',
    '/sign-input',
    '/apiary',
    '/.well-known/a/...',
    '/a%20b',
    '/search?next=%2Fa&from=//b/../c',
  ])('accepts %s', (path) => {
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
    '/a\tb',
    '/a\u0000b',
    '/a\u007fb',
    '//[',
    '/.//evil.com',
    '/..//evil.com',
    '/%2f/evil.com',
    '/%2F%2Fevil.com',
    '/%5cevil.com',
    '/%2e//evil.com',
    '/a/%2E%2e/b',
    '/a/.',
    '/a/..',
    '/a//b',
    '/a?',
    '/a#',
    '/a"b',
    "/?q='",
    '/api',
    '/api/auth/me',
    '/sign-in',
    '/sign-in/confirm',
    '/sign-in?returnTo=%2F',
    '/a/../sign-in',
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

describe('signInConfirmSchema', () => {
  const token = 'a'.repeat(43);

  it('takes a link token, or an address with its code', () => {
    expect(signInConfirmSchema.parse({ token })).toEqual({ token });
    expect(signInConfirmSchema.parse({ email: ' A@Example.com ', code: ' 012 345 ' })).toEqual({
      email: 'a@example.com',
      code: '012345',
    });
  });

  it.each([
    {},
    { token: 'short' },
    { token: `${token}=` },
    { email: 'a@example.com' },
    { email: 'a@example.com', code: '12345' },
    { email: 'a@example.com', code: '1234567' },
    { email: 'a@example.com', code: '12a456' },
    { token, email: 'a@example.com', code: '123456' },
  ])('refuses %j', (value) => {
    expect(signInConfirmSchema.safeParse(value).success).toBe(false);
  });
});
