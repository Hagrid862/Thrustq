import { WEBHOOK_URL_MAX_LENGTH } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { webhookUrlProblem } from './webhook-url.js';

const longUrl = (length: number) => `https://example.test/${'a'.repeat(length - 'https://example.test/'.length)}`;

describe('the address of a webhook', () => {
  it('accepts https everywhere', () => {
    for (const production of [true, false]) {
      expect(webhookUrlProblem('https://hooks.example.test/thrustq?x=1', production)).toBeNull();
      expect(webhookUrlProblem('https://localhost:8443/hook', production)).toBeNull();
    }
  });

  it('accepts http://localhost outside production only', () => {
    expect(webhookUrlProblem('http://localhost:4000/hook', false)).toBeNull();
    expect(webhookUrlProblem('http://localhost/hook', false)).toBeNull();
    expect(webhookUrlProblem('http://localhost:4000/hook', true)).toMatch(/https/);
  });

  it('refuses a username or a password, with or without a value, in both modes (#527)', () => {
    for (const production of [true, false]) {
      for (const value of [
        'https://user:pw@hooks.example.test/hook',
        'https://user@hooks.example.test/hook',
        'https://:pw@hooks.example.test/hook',
        'http://user:pw@localhost:4000/hook',
      ]) {
        expect(webhookUrlProblem(value, production), value).toMatch(/username/);
      }
    }
  });

  it('refuses every other scheme and every other http host, in both modes', () => {
    for (const production of [true, false]) {
      for (const value of [
        'http://example.test/hook',
        'http://127.0.0.1/hook',
        'http://localhost.example.test/hook',
        'http://user@localhost.evil.test/hook',
        'ftp://example.test/hook',
        'javascript:alert(1)',
        'file:///etc/passwd',
        'example.test/hook',
        '//example.test/hook',
        '/hook',
        '',
        'not a url',
      ]) {
        expect(webhookUrlProblem(value, production), `${value} (production: ${production})`).not.toBeNull();
      }
    }
  });

  it('allows 2,048 characters and refuses 2,049', () => {
    expect(webhookUrlProblem(longUrl(WEBHOOK_URL_MAX_LENGTH), true)).toBeNull();
    expect(webhookUrlProblem(longUrl(WEBHOOK_URL_MAX_LENGTH + 1), true)).toMatch(/at most 2048/);
  });

  it('refuses spaces, control characters and backslashes, which other parsers read differently', () => {
    for (const value of [
      ' https://hooks.example.test/x ',
      'https://hooks.example.test/x\ny',
      'https://hooks.example.test/x\ty',
      'https://hooks.example.test\\@127.0.0.1/',
      'https://hooks.example.test/\u0000',
    ])
      expect(webhookUrlProblem(value, true), JSON.stringify(value)).toMatch(
        /spaces, control characters or backslashes/,
      );
  });
});
