import {
  type CreateEmailInvitationsResult,
  INVITATION_EXPIRES_IN_DAYS,
  INVITATION_MAX_EMAILS,
  type Invitation,
  type InvitationScope,
  type WorkspaceRole,
} from '@thrustq/shared';
import { api } from '../api/client';
import { ApiRequestError } from '../api/error';
import { NEEDS_CONNECTION_TEXT } from '../sync/connection-guard';

/**
 * The owner's side of invitations (F2, #98): what the Invite dialog and the pending list ask the API, and the words
 * they use. The people who hold a token have their own module (`accept.ts`). Plain TypeScript with no React.
 */

/** Where an invitation leads, as the page being shown says: the workspace, a team, or a project (F2 step 1). */
export type InviteScope =
  | { kind: 'workspace' }
  | { kind: 'team'; teamId: string; teamName: string }
  | { kind: 'project'; projectId: string; projectName: string; teamId: string; teamName: string };

/** The scope as the API takes it: nothing for the workspace, `teamId` for a team, `projectId` for a project. */
export function scopeBody(scope: InviteScope): InvitationScope {
  switch (scope.kind) {
    case 'workspace':
      return {};
    case 'team':
      return { teamId: scope.teamId };
    case 'project':
      return { projectId: scope.projectId };
  }
}

/** The scope an existing invitation was made for, to send it again: the project when it has one, else the team. */
export function scopeOfInvitation(invitation: Pick<Invitation, 'teamId' | 'projectId'>): InvitationScope {
  if (invitation.projectId) return { projectId: invitation.projectId };
  if (invitation.teamId) return { teamId: invitation.teamId };
  return {};
}

/** The word a scope has in "Already in this team" and in the dialog's title. */
const scopeNoun = { workspace: 'workspace', team: 'team', project: 'project' } as const;

/** The dialog's title: who is being invited to what. */
export function inviteTitle(scope: InviteScope, workspaceName: string): string {
  switch (scope.kind) {
    case 'workspace':
      return `Invite people to ${workspaceName}`;
    case 'team':
      return `Invite people to ${scope.teamName}`;
    case 'project':
      return `Invite people to ${scope.projectName}`;
  }
}

/**
 * The names as a sentence lists them. A workspace, team and project may share a name ("They join Acme, Acme and Web"),
 * so when two of them do, each is said with what it is: "the Acme workspace, the Acme team and the Web project".
 */
function named(...names: [name: string, kind: string][]): string[] {
  const shared = new Set(names.map(([name]) => name)).size < names.length;
  return names.map(([name, kind]) => (shared ? `the ${name} ${kind}` : name));
}

/**
 * What joining does, in the three rules of F2 step 3. Shown in the dialog before anything is sent, because the owner
 * decides what the invited person sees.
 */
export function scopeExplanation(scope: InviteScope, workspaceName: string, role: WorkspaceRole = 'member'): string {
  if (role === 'owner') return ownerExplanation(scope, workspaceName);
  switch (scope.kind) {
    case 'workspace':
      return `They join ${workspaceName} and see only its public teams until you add them to a team.`;
    case 'team': {
      const [workspace, team] = named([workspaceName, 'workspace'], [scope.teamName, 'team']);
      return `They join ${workspace} and ${team}, and see the team’s public projects.`;
    }
    case 'project': {
      const [workspace, team, project] = named(
        [workspaceName, 'workspace'],
        [scope.teamName, 'team'],
        [scope.projectName, 'project'],
      );
      return `They join ${workspace}, ${team} and ${project}. They see ${project} and the team’s public projects.`;
    }
  }
}

/** For an owner the scope only says what they are added to: they see all of the workspace (D10). */
function ownerExplanation(scope: InviteScope, workspaceName: string): string {
  const owner = `They join ${workspaceName} as an owner and can see and change everything in it.`;
  switch (scope.kind) {
    case 'workspace':
      return owner;
    case 'team':
      return `${owner} They are added to the ${scope.teamName} team.`;
    case 'project':
      return `${owner} They are added to the ${scope.teamName} team and the ${scope.projectName} project.`;
  }
}

/** The line under the explanation: when an invitation stops working (D18). */
export const EXPIRY_TEXT = `Invitations expire after ${INVITATION_EXPIRES_IN_DAYS} days. A link works once.`;

/**
 * The addresses in what was typed or pasted. What sits in angle brackets is an address, whatever stands before it:
 * "Ana Kowalska <ana@example.com>" and `"Kowalska, Ana" <ana@example.com>` give `ana@example.com`. The rest is split
 * at spaces, commas, semicolons and new lines. The same address (in any case) is kept once. Whether each one is an
 * address is the API's to say (F2: "the rest of the list still sends").
 */
export function parseEmails(text: string): string[] {
  const seen = new Set<string>();
  const emails: string[] = [];
  const add = (email: string) => {
    const key = email.toLowerCase();
    if (email === '' || seen.has(key)) return;
    seen.add(key);
    emails.push(email);
  };
  // Pasted from a mail client's To field: "Name" <address>, in the order they stand.
  const pattern = /(?:"[^"]*"\s*|[^<>;@\n]{0,100}?)<([^<>\s]*)>|[^\s,;]+/g;
  for (const match of text.matchAll(pattern)) add(match[1] ?? match[0]);
  return emails;
}

export const TOO_MANY_EMAILS_TEXT = `Invite up to ${INVITATION_MAX_EMAILS} people at a time.`;

/** Why a request got no usable answer, in the cases the dialog and the list word differently. */
export type InviteTrouble =
  | { kind: 'rate-limited'; retryAfterSeconds: number | undefined }
  | { kind: 'offline' }
  | { kind: 'forbidden' }
  | { kind: 'not-found' }
  | { kind: 'failed' };

function troubleOf(error: unknown): InviteTrouble {
  if (!(error instanceof ApiRequestError)) return { kind: 'failed' };
  switch (error.code) {
    case 'rate_limited':
      return { kind: 'rate-limited', retryAfterSeconds: error.retryAfterSeconds };
    case 'network_error':
      return { kind: 'offline' };
    case 'forbidden':
      return { kind: 'forbidden' };
    case 'not_found':
      return { kind: 'not-found' };
    default:
      return { kind: 'failed' };
  }
}

/** A sentence for a trouble, for the dialog's line and for toasts. `what` completes "Couldn’t …". */
export function troubleText(trouble: InviteTrouble, what: string): string {
  switch (trouble.kind) {
    case 'rate-limited': {
      const seconds = trouble.retryAfterSeconds;
      const wait =
        seconds === undefined ? 'later' : seconds < 90 ? 'in a minute' : `in ${Math.ceil(seconds / 60)} minutes`;
      return `Too many invitations from this workspace. Try again ${wait}.`;
    }
    case 'offline':
      return NEEDS_CONNECTION_TEXT;
    case 'forbidden':
      return 'Only owners and admins can invite people.';
    case 'not-found':
      return `Couldn’t ${what}: the team or project is no longer there.`;
    case 'failed':
      return `Couldn’t ${what}. Try again.`;
  }
}

export type Attempt<T> = { ok: true; value: T } | { ok: false; trouble: InviteTrouble };

async function attempt<T>(run: () => Promise<T>): Promise<Attempt<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    return { ok: false, trouble: troubleOf(error) };
  }
}

/** `POST /api/invitations`. Without `role` a resend keeps the one the invitation has. Never throws. */
export function inviteByEmail(
  emails: string[],
  scope: InvitationScope,
  role?: WorkspaceRole,
): Promise<Attempt<CreateEmailInvitationsResult>> {
  return attempt(() => api('post', '/api/invitations', { body: { emails, ...scope, ...(role ? { role } : {}) } }));
}

/** What the dialog says about the role chosen. */
export const ROLE_EXPLANATION: Record<WorkspaceRole, string> = {
  member: 'Members see public teams, and the teams and projects they are in.',
  admin: 'Admins also manage members, teams and projects. Private ones they are not in stay hidden from them.',
  guest: 'Guests see only the teams they are added to.',
  owner: 'Owners can see and change everything, members and settings included.',
};

/** Why a guest can't be invited from a page of no team (#715). */
export const GUEST_NEEDS_TEAM_TEXT = 'A guest is invited to a team: open a team or a project, then invite.';

/** Why "Copy invitation link" is off while another role than Member is chosen: a link is for whoever holds it. */
export const LINK_IS_MEMBER_TEXT = 'A link always invites a member. Send an email to give another role.';

/** The hint for an address that is in the workspace already: inviting doesn't change their role. */
export function keptRoleText(email: string): string {
  return `${email} is in the workspace already. Change their role on the Members page.`;
}

/** `POST /api/invitations/link`: a link for one person, shown once. Never throws. */
export function createInviteLink(scope: InvitationScope): Promise<Attempt<string>> {
  return attempt(async () => (await api('post', '/api/invitations/link', { body: scope })).link);
}

/** `GET /api/invitations`: the pending ones, of the team or project when the scope names one. Never throws. */
export function listPendingInvitations(scope: InvitationScope, signal?: AbortSignal): Promise<Attempt<Invitation[]>> {
  return attempt(
    async () => (await api('get', '/api/invitations', { query: scope, ...(signal ? { signal } : {}) })).invitations,
  );
}

/** `DELETE /api/invitations/{id}`. Never throws. */
export function revokeInvitation(invitationId: string): Promise<Attempt<Invitation>> {
  return attempt(() => api('delete', '/api/invitations/{invitationId}', { path: { invitationId } }));
}

/** One address of a send, as the dialog words it. `null` for the ones that need no words (invited, resent). */
export function emailProblem(
  result: CreateEmailInvitationsResult['results'][number],
  scope: InviteScope,
): string | null {
  switch (result.status) {
    case 'invalid_email':
      return 'Invalid email';
    case 'already_in_scope':
      return `Already in this ${scopeNoun[scope.kind]}`;
    default:
      return null;
  }
}

/** What was sent, in a toast: "Invitation sent to ana@example.com", "3 invitations sent". */
export function sentText(emails: readonly string[]): string {
  const [first] = emails;
  return emails.length === 1 && first ? `Invitation sent to ${first}` : `${emails.length} invitations sent`;
}

/** The hint under a sent address that belongs to another workspace (D19): the invitation went out all the same. */
export function otherWorkspaceText(email: string): string {
  return `${email} is in another workspace and can’t join until they leave it.`;
}

/**
 * Copies `text` (or the text a promise will bring) to the clipboard. `false` when the browser refuses: no clipboard,
 * or the site isn't allowed to write to it. A promise goes in as a `ClipboardItem` so Safari, which wants the write
 * to start inside the click, still takes a link that had to be fetched first.
 */
export async function copyText(text: string | Promise<string>): Promise<boolean> {
  try {
    const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard;
    if (!clipboard) return false;
    if (typeof text !== 'string' && typeof ClipboardItem !== 'undefined' && typeof clipboard.write === 'function') {
      const blob = text.then((value) => new Blob([value], { type: 'text/plain' }));
      await clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
      return true;
    }
    await clipboard.writeText(await text);
    return true;
  } catch {
    return false;
  }
}

/** "Expires Dec 19": the day an invitation stops working, in the viewer's own calendar. */
export function expiryText(expiresAt: string, now = Date.now()): string {
  const date = new Date(expiresAt);
  if (Number.isNaN(date.getTime())) return '';
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  const day = new Intl.DateTimeFormat('en', {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(date);
  return `Expires ${day}`;
}
