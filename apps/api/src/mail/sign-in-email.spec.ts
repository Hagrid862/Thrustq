import { describe, expect, it } from 'vitest';
import { signInEmail } from './sign-in-email.js';

const content = { link: 'https://app.example.com/sign-in/confirm?token=abc', code: '004217', expiresInMinutes: 15 };

describe('signInEmail', () => {
  it('has the link, the code and the expiry in plain text and in HTML', () => {
    const { subject, text, html } = signInEmail(content);
    expect(subject).toBe('Sign in to Thrustq');
    for (const body of [text, html]) {
      expect(body).toContain(content.link);
      expect(body).toContain(content.code);
      expect(body).toContain('expire in 15 minutes');
    }
  });

  it('keeps the secrets out of the subject, which shows in notifications', () => {
    const { subject } = signInEmail(content);
    expect(subject).not.toContain(content.code);
    expect(subject).not.toContain('abc');
  });

  it('says "1 minute"', () => {
    expect(signInEmail({ ...content, expiresInMinutes: 1 }).text).toContain('expire in 1 minute.');
  });

  it('loads nothing from elsewhere', () => {
    const { html } = signInEmail(content);
    expect(html).not.toMatch(/<(img|script|link|iframe|object|video)\b|\bsrc=|url\(|@import/i);
  });

  it('has colours for dark and light mail clients', () => {
    const { html } = signInEmail(content);
    expect(html).toContain('<meta name="color-scheme" content="light dark">');
    expect(html).toContain('@media (prefers-color-scheme: dark)');
  });

  it('cannot be broken out of by what the link contains', () => {
    const link = 'https://app.example.com/a?next="><img src=x onerror=alert(1)>&b=\'\n\nInjected line';
    const { text, html } = signInEmail({ ...content, link });
    expect(html).not.toContain('<img');
    expect(html).not.toContain('next="');
    expect(html).toContain('&amp;b=');
    expect(text).not.toMatch(/^Injected/m);
  });

  it.each(['javascript:alert(1)', 'data:text/html,hi', '/sign-in/confirm', 'not a link'])(
    'refuses the link %s',
    (link) => {
      expect(() => signInEmail({ ...content, link })).toThrow('http(s) URL');
    },
  );

  it.each(['12345', '1234567', '<b>123</b>', '12 456'])('refuses the code %s without repeating it', (code) => {
    expect(() => signInEmail({ ...content, code })).toThrow(/^The sign-in code must be 6 digits$/);
  });

  it.each([0, -1, 1.5, Number.NaN])('refuses an expiry of %s minutes', (expiresInMinutes) => {
    expect(() => signInEmail({ ...content, expiresInMinutes })).toThrow('whole number of minutes');
  });
});
