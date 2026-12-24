// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError } from '../api/error';

const api = vi.hoisted(() => vi.fn());
vi.mock('../api/client', () => ({ api }));

import {
  copyText,
  createInviteLink,
  emailProblem,
  expiryText,
  type InviteScope,
  inviteByEmail,
  inviteTitle,
  listPendingInvitations,
  otherWorkspaceText,
  parseEmails,
  revokeInvitation,
  scopeBody,
  scopeExplanation,
  scopeOfInvitation,
  sentText,
  troubleText,
} from './invite';

const team = { kind: 'team', teamId: 't1', teamName: 'Web' } as const satisfies InviteScope;
const project = {
  kind: 'project',
  projectId: 'p1',
  projectName: 'Website',
  teamId: 't1',
  teamName: 'Web',
} as const satisfies InviteScope;
const workspace = { kind: 'workspace' } as const satisfies InviteScope;

afterEach(() => {
  vi.restoreAllMocks();
  api.mockReset();
});

describe('parseEmails', () => {
  it('splits at commas, spaces, semicolons and new lines', () => {
    expect(parseEmails('a@x.test, b@x.test;c@x.test\nd@x.test  e@x.test')).toEqual([
      'a@x.test',
      'b@x.test',
      'c@x.test',
      'd@x.test',
      'e@x.test',
    ]);
  });

  it('keeps an address once, whatever its case, and drops empty parts', () => {
    expect(parseEmails(' A@x.test,, a@X.test ,\n')).toEqual(['A@x.test']);
    expect(parseEmails('   ')).toEqual([]);
  });

  it('takes the address out of a pasted "Name <address>", whatever the name looks like', () => {
    expect(parseEmails('<a@x.test>')).toEqual(['a@x.test']);
    expect(parseEmails('Ana Kowalska <ana@example.com>, Ben <ben@example.com>')).toEqual([
      'ana@example.com',
      'ben@example.com',
    ]);
    expect(parseEmails('"Kowalska, Ana" <ana@example.com>')).toEqual(['ana@example.com']);
    expect(parseEmails('Ana <ana@example.com>\nben@example.com; "Cal" <cal@example.com> dee@example.com')).toEqual([
      'ana@example.com',
      'ben@example.com',
      'cal@example.com',
      'dee@example.com',
    ]);
  });

  it('reads an unquoted name with a comma, the way Outlook pastes it', () => {
    expect(parseEmails('Doe, John <john@x.test>; Roe, Jane <jane@x.test>')).toEqual(['john@x.test', 'jane@x.test']);
    expect(parseEmails('a@x.test, Cal <c@x.test>')).toEqual(['a@x.test', 'c@x.test']);
  });

  it('stays fast on a very long paste', () => {
    const text = Array.from({ length: 20000 }, (_, index) => `w${index}`).join(', ');
    const started = performance.now();
    expect(parseEmails(text)).toHaveLength(20000);
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('does not lose bare addresses written before a bracketed one', () => {
    expect(parseEmails('a@x.test b@x.test Cal <c@x.test>')).toEqual(['a@x.test', 'b@x.test', 'c@x.test']);
  });

  it('leaves what is not an address to the API', () => {
    expect(parseEmails('nope')).toEqual(['nope']);
  });
});

describe('scope', () => {
  it('goes to the API as the workspace, the team or the project', () => {
    expect(scopeBody(workspace)).toEqual({});
    expect(scopeBody(team)).toEqual({ teamId: 't1' });
    expect(scopeBody(project)).toEqual({ projectId: 'p1' });
  });

  it('is read back from an invitation: the project first, then the team', () => {
    expect(scopeOfInvitation({ teamId: 't1', projectId: 'p1' })).toEqual({ projectId: 'p1' });
    expect(scopeOfInvitation({ teamId: 't1', projectId: null })).toEqual({ teamId: 't1' });
    expect(scopeOfInvitation({ teamId: null, projectId: null })).toEqual({});
  });

  it('names what the person is invited to', () => {
    expect(inviteTitle(workspace, 'Acme')).toBe('Invite people to Acme');
    expect(inviteTitle(team, 'Acme')).toBe('Invite people to Web');
    expect(inviteTitle(project, 'Acme')).toBe('Invite people to Website');
  });

  it('explains what joining shows, by the rules of F2 step 3', () => {
    expect(scopeExplanation(workspace, 'Acme')).toBe(
      'They join Acme and see only its public teams until you add them to a team.',
    );
    expect(scopeExplanation(team, 'Acme')).toBe('They join Acme and Web, and see the team’s public projects.');
    expect(scopeExplanation(project, 'Acme')).toBe(
      'They join Acme, Web and Website. They see Website and the team’s public projects.',
    );
  });

  it('says an owner sees everything, whatever the invitation is scoped to (#700)', () => {
    expect(scopeExplanation(workspace, 'Acme', 'owner')).toBe(
      'They join Acme as an owner and can see and change everything in it.',
    );
    expect(scopeExplanation(team, 'Acme', 'owner')).toBe(
      'They join Acme as an owner and can see and change everything in it. They are added to the Web team.',
    );
    expect(scopeExplanation(project, 'Acme', 'owner')).toBe(
      'They join Acme as an owner and can see and change everything in it. They are added to the Web team and the Website project.',
    );
  });

  it('says what each name is when two of them are the same', () => {
    expect(scopeExplanation(team, 'Web')).toBe(
      'They join the Web workspace and the Web team, and see the team’s public projects.',
    );
    expect(scopeExplanation(project, 'Web')).toBe(
      'They join the Web workspace, the Web team and the Website project. They see the Website project and the team’s public projects.',
    );
  });
});

describe('words', () => {
  it('words the problem of an address, by scope', () => {
    const result = (status: 'invalid_email' | 'already_in_scope' | 'invited') => ({
      email: 'a@x.test',
      status,
      invitation: null,
      inOtherWorkspace: false,
    });
    expect(emailProblem(result('invalid_email'), team)).toBe('Invalid email');
    expect(emailProblem(result('already_in_scope'), workspace)).toBe('Already in this workspace');
    expect(emailProblem(result('already_in_scope'), team)).toBe('Already in this team');
    expect(emailProblem(result('already_in_scope'), project)).toBe('Already in this project');
    expect(emailProblem(result('invited'), project)).toBeNull();
  });

  it('says what was sent', () => {
    expect(sentText(['a@x.test'])).toBe('Invitation sent to a@x.test');
    expect(sentText(['a@x.test', 'b@x.test'])).toBe('2 invitations sent');
  });

  it('tells which workspace the address is in', () => {
    expect(otherWorkspaceText('a@x.test')).toBe('a@x.test is in another workspace and can’t join until they leave it.');
  });

  it.each([
    [{ kind: 'offline' }, 'Needs a connection'],
    [{ kind: 'forbidden' }, 'Only owners and admins can invite people.'],
    [{ kind: 'not-found' }, 'Couldn’t send: the team or project is no longer there.'],
    [{ kind: 'failed' }, 'Couldn’t send. Try again.'],
    [
      { kind: 'rate-limited', retryAfterSeconds: 30 },
      'Too many invitations from this workspace. Try again in a minute.',
    ],
    [
      { kind: 'rate-limited', retryAfterSeconds: 600 },
      'Too many invitations from this workspace. Try again in 10 minutes.',
    ],
    [
      { kind: 'rate-limited', retryAfterSeconds: undefined },
      'Too many invitations from this workspace. Try again later.',
    ],
  ] as const)('words the trouble %j', (trouble, text) => {
    expect(troubleText(trouble, 'send')).toBe(text);
  });
});

describe('expiryText', () => {
  const now = Date.parse('2026-12-12T10:00:00.000Z');

  it('gives the day, with the year only when it is another one', () => {
    expect(expiryText('2026-12-19T12:00:00.000Z', now)).toBe('Expires Dec 19');
    expect(expiryText('2027-01-02T12:00:00.000Z', now)).toBe('Expires Jan 2, 2027');
  });

  it('says nothing for a date it cannot read', () => {
    expect(expiryText('soon', now)).toBe('');
  });
});

describe('the API calls', () => {
  const invitation = { id: 'i1', kind: 'email', email: 'a@x.test', teamId: null, projectId: null };

  it('invites addresses to a scope', async () => {
    api.mockResolvedValue({ results: [] });
    expect(await inviteByEmail(['a@x.test'], { teamId: 't1' })).toEqual({ ok: true, value: { results: [] } });
    expect(api).toHaveBeenCalledWith('post', '/api/invitations', { body: { emails: ['a@x.test'], teamId: 't1' } });
  });

  it('makes a link and gives its address', async () => {
    api.mockResolvedValue({ invitation, link: 'https://x.test/invite#token=abc' });
    expect(await createInviteLink({ projectId: 'p1' })).toEqual({ ok: true, value: 'https://x.test/invite#token=abc' });
    expect(api).toHaveBeenCalledWith('post', '/api/invitations/link', { body: { projectId: 'p1' } });
  });

  it('lists the pending ones and revokes one', async () => {
    api.mockResolvedValueOnce({ invitations: [invitation] });
    expect(await listPendingInvitations({})).toEqual({ ok: true, value: [invitation] });
    expect(api).toHaveBeenCalledWith('get', '/api/invitations', { query: {} });
    api.mockResolvedValueOnce(invitation);
    await revokeInvitation('i1');
    expect(api).toHaveBeenLastCalledWith('delete', '/api/invitations/{invitationId}', { path: { invitationId: 'i1' } });
  });

  it.each([
    ['rate_limited', 429, { kind: 'rate-limited', retryAfterSeconds: 12 }],
    ['network_error', 0, { kind: 'offline' }],
    ['forbidden', 403, { kind: 'forbidden' }],
    ['not_found', 404, { kind: 'not-found' }],
    ['internal_error', 500, { kind: 'failed' }],
  ] as const)('turns the error %s into a trouble, and never throws', async (code, status, trouble) => {
    api.mockRejectedValue(new ApiRequestError('no', { code: code, status, retryAfterSeconds: 12 }));
    expect(await inviteByEmail(['a@x.test'], {})).toEqual({ ok: false, trouble });
  });

  it('calls anything else that went wrong a failure', async () => {
    api.mockRejectedValue(new Error('boom'));
    expect(await revokeInvitation('i1')).toEqual({ ok: false, trouble: { kind: 'failed' } });
  });
});

describe('copyText', () => {
  const clipboard = (value: object | undefined) =>
    Object.defineProperty(navigator, 'clipboard', { value, configurable: true });

  afterEach(() => {
    clipboard(undefined);
    vi.unstubAllGlobals();
  });

  it('writes the text', async () => {
    const writeText = vi.fn(async () => {});
    clipboard({ writeText });
    expect(await copyText('hello')).toBe(true);
    expect(writeText).toHaveBeenCalledWith('hello');
  });

  it('waits for text that is still on its way', async () => {
    const writeText = vi.fn(async () => {});
    clipboard({ writeText });
    expect(await copyText(Promise.resolve('later'))).toBe(true);
    expect(writeText).toHaveBeenCalledWith('later');
  });

  it('hands a promise to the clipboard as an item where the browser has them (Safari needs the click)', async () => {
    const write = vi.fn(async () => {});
    clipboard({ write, writeText: vi.fn() });
    vi.stubGlobal(
      'ClipboardItem',
      class {
        constructor(readonly items: Record<string, unknown>) {}
      },
    );
    expect(await copyText(Promise.resolve('later'))).toBe(true);
    expect(write).toHaveBeenCalledOnce();
  });

  it('says false when the browser has no clipboard or refuses it', async () => {
    clipboard(undefined);
    expect(await copyText('x')).toBe(false);
    clipboard({
      writeText: async () => {
        throw new DOMException('blocked', 'NotAllowedError');
      },
    });
    expect(await copyText('x')).toBe(false);
  });

  it('says false when the text never arrives', async () => {
    clipboard({ writeText: vi.fn() });
    expect(await copyText(Promise.reject(new Error('no link')))).toBe(false);
  });
});
