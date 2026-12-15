import { describe, expect, it } from 'vitest';
import { type DigestEmailContent, type DigestGroup, type DigestItem, digestEmail } from './digest-email.js';

const content: DigestEmailContent = {
  groups: [
    {
      workspaceName: 'Acme',
      inboxLink: 'https://app.example.com/acme/inbox',
      items: [
        {
          issueKey: 'WEB-42',
          title: 'Fix the login page',
          what: 'Ada commented',
          link: 'https://app.example.com/acme/issue/WEB-42',
        },
        {
          issueKey: 'WEB-7',
          title: 'Dark mode',
          what: 'Ben assigned you',
          link: 'https://app.example.com/acme/issue/WEB-7',
        },
      ],
      unsubscribe: [
        { label: 'Comments', link: 'https://app.example.com/unsubscribe#token=comments' },
        { label: 'Assigned to you', link: 'https://app.example.com/unsubscribe#token=assigned' },
      ],
    },
  ],
  unsubscribeAllLink: 'https://app.example.com/unsubscribe#token=all',
  unsubscribePostUrl: 'https://app.example.com/api/notifications/unsubscribe?token=all',
};

const group = content.groups[0] as DigestGroup;
const first = group.items[0] as DigestItem;

describe('digestEmail', () => {
  it('lists each notification with its issue ID, title, what happened and a link, in text and HTML', () => {
    const { subject, text, html } = digestEmail(content);
    expect(subject).toBe('2 new notifications on Thrustq');
    for (const body of [text, html]) {
      for (const part of [
        'WEB-42',
        'Fix the login page',
        'Ada commented',
        'https://app.example.com/acme/issue/WEB-42',
        'WEB-7',
        'Ben assigned you',
        'Acme',
        'https://app.example.com/acme/inbox',
      ]) {
        expect(body).toContain(part);
      }
    }
  });

  it('names the one notification in the subject when there is only one', () => {
    const email = digestEmail({ ...content, groups: [{ ...group, items: [first] }] });
    expect(email.subject).toBe('Ada commented: WEB-42 Fix the login page');
  });

  it('cuts a long title by characters, so an emoji at the cut is not split in half', () => {
    const title = `${'a'.repeat(79)}😀 and the rest`;
    const email = digestEmail({ ...content, groups: [{ ...group, items: [{ ...first, title }] }] });
    // encodeURIComponent throws on a lone surrogate.
    expect(() => encodeURIComponent(email.subject)).not.toThrow();
    expect(email.subject.endsWith(`${'a'.repeat(79)}😀`)).toBe(true);
  });

  it('has an unsubscribe link per type and one for everything', () => {
    const { text, html } = digestEmail(content);
    for (const body of [text, html]) {
      expect(body).toContain('https://app.example.com/unsubscribe#token=comments');
      expect(body).toContain('https://app.example.com/unsubscribe#token=assigned');
      expect(body).toContain('https://app.example.com/unsubscribe#token=all');
    }
  });

  it('carries the one-click unsubscribe headers of RFC 8058', () => {
    expect(digestEmail(content).headers).toEqual({
      'List-Unsubscribe': '<https://app.example.com/api/notifications/unsubscribe?token=all>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
  });

  it('groups by workspace', () => {
    const email = digestEmail({
      ...content,
      groups: [group, { ...group, workspaceName: 'Other', inboxLink: 'https://app.example.com/other/inbox' }],
    });
    expect(email.subject).toBe('4 new notifications on Thrustq');
    expect(email.text.indexOf('Acme')).toBeLessThan(email.text.indexOf('Other'));
    expect(email.html).toContain('https://app.example.com/other/inbox');
  });

  it('loads nothing from elsewhere and has colours for dark mail clients', () => {
    const { html } = digestEmail(content);
    expect(html).not.toMatch(/<(img|script|link|iframe|object|video)\b|\bsrc=|url\(|@import/i);
    expect(html).toContain('@media (prefers-color-scheme: dark)');
  });

  it('cannot be broken out of by a title, a name or a link', () => {
    const item = {
      issueKey: 'WEB-1',
      title: '<img src=x onerror=alert(1)>\n\nInjected: line',
      what: '"><script>alert(1)</script> commented',
      link: 'https://app.example.com/a?next="><img src=x>&b=\'',
    };
    const { subject, text, html } = digestEmail({
      ...content,
      groups: [{ ...group, workspaceName: '<b>Acme</b>\nBcc: x@example.test', items: [item] }],
    });
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<b>Acme');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(subject).not.toMatch(/[\r\n]/);
    expect(text).not.toMatch(/^Injected/m);
    expect(text).not.toMatch(/^Bcc:/m);
  });

  it('keeps a long title short in the subject', () => {
    const item = { ...first, title: 'x'.repeat(500) };
    expect(digestEmail({ ...content, groups: [{ ...group, items: [item] }] }).subject.length).toBeLessThan(140);
  });

  it.each(['javascript:alert(1)', 'data:text/html,hi', '/acme/inbox', 'not a link'])('refuses the link %s', (link) => {
    expect(() => digestEmail({ ...content, unsubscribePostUrl: link })).toThrow('http(s) URL');
    expect(() => digestEmail({ ...content, unsubscribeAllLink: link })).toThrow('http(s) URL');
    expect(() => digestEmail({ ...content, groups: [{ ...group, inboxLink: link }] })).toThrow('http(s) URL');
  });

  it('is not sent for nothing', () => {
    expect(() => digestEmail({ ...content, groups: [] })).toThrow('at least one notification');
  });
});
