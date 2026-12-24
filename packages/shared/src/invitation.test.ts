import { describe, expect, it } from 'vitest';
import { signInRequestSchema } from './auth.js';
import {
  acceptInvitationResultSchema,
  createEmailInvitationsSchema,
  createLinkInvitationSchema,
  INVITATION_MAX_EMAILS,
  invitationTokenBodySchema,
  invitationTokenSchema,
} from './invitation.js';

const id = '0193f300-0000-7000-8000-000000000001';

describe('createEmailInvitationsSchema', () => {
  it('takes addresses as they are typed, to be checked one by one', () => {
    expect(createEmailInvitationsSchema.parse({ emails: ['a@example.test', 'not an address'] }).emails).toHaveLength(2);
  });

  it('takes a team or a project', () => {
    expect(createEmailInvitationsSchema.parse({ emails: ['a@example.test'], teamId: id, projectId: id })).toMatchObject(
      {
        teamId: id,
        projectId: id,
      },
    );
  });

  it.each([
    ['no address', { emails: [] }],
    ['too many addresses', { emails: Array.from({ length: INVITATION_MAX_EMAILS + 1 }, () => 'a@example.test') }],
    ['a field it does not know', { emails: ['a@example.test'], colour: 'red' }],
    ['a role that does not exist', { emails: ['a@example.test'], role: 'superuser' }],
    ['a team that is not an id', { emails: ['a@example.test'], teamId: 'nope' }],
  ])('refuses %s', (_, body) => {
    expect(createEmailInvitationsSchema.safeParse(body).success).toBe(false);
  });
});

describe('createLinkInvitationSchema', () => {
  it('takes no role: a link never makes an owner (#700)', () => {
    expect(createLinkInvitationSchema.safeParse({ role: 'owner' }).success).toBe(false);
  });

  it('takes only the scope', () => {
    expect(createLinkInvitationSchema.parse({})).toEqual({});
    expect(createLinkInvitationSchema.safeParse({ email: 'a@example.test' }).success).toBe(false);
  });
});

describe('invitationTokenSchema', () => {
  it('is the 43 characters of 32 random bytes in base64url', () => {
    expect(invitationTokenSchema.safeParse('a'.repeat(43)).success).toBe(true);
    for (const value of ['a'.repeat(42), 'a'.repeat(44), `${'a'.repeat(42)}+`, '']) {
      expect(invitationTokenSchema.safeParse(value).success).toBe(false);
    }
  });
});

describe('signInRequestSchema', () => {
  it('may carry the token of an invitation link', () => {
    const token = 'a'.repeat(43);
    expect(signInRequestSchema.parse({ email: 'A@Example.test', invitationToken: token })).toEqual({
      email: 'a@example.test',
      invitationToken: token,
    });
    expect(signInRequestSchema.safeParse({ email: 'a@example.test', invitationToken: 'short' }).success).toBe(false);
  });
});

describe('invitationTokenBodySchema', () => {
  it('takes the token and nothing else', () => {
    const token = 'a'.repeat(43);
    expect(invitationTokenBodySchema.parse({ token })).toEqual({ token });
    expect(invitationTokenBodySchema.safeParse({ token, email: 'a@example.test' }).success).toBe(false);
    expect(invitationTokenBodySchema.safeParse({ token: 'short' }).success).toBe(false);
  });
});

describe('acceptInvitationResultSchema', () => {
  it.each(['wrong_account', 'blocked', 'expired', 'revoked', 'used'])('has the state %s on its own', (status) => {
    expect(acceptInvitationResultSchema.parse({ status })).toEqual({ status });
  });

  it('says where the person landed', () => {
    const workspace = { id, name: 'Acme', slug: 'acme' };
    expect(
      acceptInvitationResultSchema.parse({ status: 'accepted', workspace, teamId: id, projectId: null }),
    ).toMatchObject({ status: 'accepted' });
  });
});
