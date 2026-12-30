import { describe, expect, it } from 'vitest';
import { invitationEmail } from './invitation-email.js';

const content = {
  link: 'https://app.example.com/invite#token=abc',
  inviter: 'Ana Kowalska',
  workspaceName: 'Acme',
  scopeName: null,
  expiresInDays: 7,
};

describe('invitationEmail', () => {
  it('says so when the invitation makes the person an owner, and not for a member', () => {
    expect(invitationEmail({ ...content, role: 'owner' }).text).toContain('on Thrustq, as an owner of the workspace.');
    expect(invitationEmail({ ...content, role: 'member' }).text).not.toContain('owner');
  });

  it('has who invited, to what, the link and the expiry in plain text and in HTML', () => {
    const { subject, text, html } = invitationEmail(content);
    expect(subject).toBe('Ana Kowalska invited you to Acme on Thrustq');
    for (const body of [text, html]) {
      expect(body).toContain('Ana Kowalska invited you to join the workspace Acme on Thrustq.');
      expect(body).toContain(content.link);
      expect(body).toContain('expires in 7 days');
    }
  });

  it('names the team or project the invitation leads to', () => {
    const { text } = invitationEmail({ ...content, scopeName: 'Platform' });
    expect(text).toContain('invited you to join Platform in the workspace Acme on Thrustq.');
  });

  it('says "1 day"', () => {
    expect(invitationEmail({ ...content, expiresInDays: 1 }).text).toContain('expires in 1 day ');
  });

  it('keeps the link out of the subject, which shows in notifications', () => {
    expect(invitationEmail(content).subject).not.toContain('abc');
  });

  it('loads nothing from elsewhere and has colours for dark mail clients', () => {
    const { html } = invitationEmail(content);
    expect(html).not.toMatch(/<(img|script|link|iframe|object|video)\b|\bsrc=|url\(|@import/i);
    expect(html).toContain('@media (prefers-color-scheme: dark)');
  });

  it('cannot be broken out of by a name or the link, and keeps the subject on one line', () => {
    const hostile = 'Eve <img src=x onerror=alert(1)>\r\nBcc: victim@example.test';
    const link = 'https://app.example.com/a?next="><img src=x>&b=\'\n\nInjected line';
    const { subject, text, html } = invitationEmail({
      ...content,
      inviter: hostile,
      workspaceName: hostile,
      scopeName: hostile,
      link,
    });
    expect(subject).not.toMatch(/[\r\n]/);
    expect(html).not.toContain('<img');
    expect(text.split('\n').some((line) => line.startsWith('Bcc:') || line.startsWith('Injected'))).toBe(false);
  });

  it.each(['javascript:alert(1)', 'data:text/html,hi', '/invite', 'not a link'])('refuses the link %s', (link) => {
    expect(() => invitationEmail({ ...content, link })).toThrow('http(s) URL');
  });

  it.each([0, 1.5, -2, Number.NaN])('refuses an expiry of %s days', (expiresInDays) => {
    expect(() => invitationEmail({ ...content, expiresInDays })).toThrow('whole number of days');
  });

  it('keeps the link out of errors', () => {
    expect(() => invitationEmail({ ...content, link: 'ftp://secret-host/secret-token' })).toThrow(
      expect.not.objectContaining({ message: expect.stringContaining('secret') }),
    );
  });
});
