import { describe, expect, it } from 'vitest';
import { invitationFrom, parseSentEmails, type SentEmail, signInFrom } from './mail-parse';

// What the API logs for the two emails the tests read, between other entries (with the colours of a terminal).
const log = `
[32m[Nest] 1  - [39m12/13/2026, 2:49:57 PM [32m    LOG[39m [38;5;3m[Http] [39mObject(5) {
  path: '/api/health',
  status: 200
}
[Nest] 1  - 12/13/2026, 2:49:57 PM     LOG [LocalMailTransport] Not sent (local transport)
To: a@e2e.test
Subject: Sign in to Thrustq

Sign in to Thrustq

Open this link and press "Sign in":

http://localhost:3200/sign-in/confirm#token=y9m9458bkg3O8-MSwAoib1oWd1fcs_qWP-4G5SSvVT8

Or type this code on the sign-in screen:

836435

The link and the code expire in 15 minutes. Using one of them also uses up the other.
[Nest] 1  - 12/13/2026, 2:50:00 PM     LOG [Http] Object(5) {
  path: '/api/health'
}
[Nest] 1  - 12/13/2026, 2:50:01 PM     LOG [LocalMailTransport] Not sent (local transport)
To: b@e2e.test
Subject: Ada invited you to Acme

Open this link to join:

http://localhost:3200/invite#token=abc_123-XYZ
`;

describe('parseSentEmails', () => {
  it('finds each email, with its recipient, subject and text, oldest first', () => {
    const emails = parseSentEmails(log);
    expect(emails.map((email) => [email.to, email.subject])).toEqual([
      ['a@e2e.test', 'Sign in to Thrustq'],
      ['b@e2e.test', 'Ada invited you to Acme'],
    ]);
    expect(emails[0]?.text).toContain('The link and the code expire in 15 minutes.');
    expect(emails[0]?.text).not.toContain('Http');
  });

  it('finds nothing in a log without emails', () => {
    expect(parseSentEmails('[Nest] 1  - LOG [Http] hello\n')).toEqual([]);
  });
});

// The log above holds exactly these two emails.
const [signInEmail, invitationEmail] = parseSentEmails(log) as [SentEmail, SentEmail];

describe('signInFrom', () => {
  it('takes the link and the code', () => {
    expect(signInFrom(signInEmail)).toEqual({
      link: 'http://localhost:3200/sign-in/confirm#token=y9m9458bkg3O8-MSwAoib1oWd1fcs_qWP-4G5SSvVT8',
      code: '836435',
    });
  });

  it('refuses another email', () => {
    expect(() => signInFrom(invitationEmail)).toThrow('Not a sign-in email');
  });
});

describe('invitationFrom', () => {
  it('takes the link', () => {
    expect(invitationFrom(invitationEmail)).toEqual({ link: 'http://localhost:3200/invite#token=abc_123-XYZ' });
  });
});
