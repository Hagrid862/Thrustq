import { z } from 'zod';
import { projectPrefixSchema, workspaceRoleSchema } from './organization.js';
import { timestampSchema } from './sync/types.js';

// Invitations (F2, F3, D18, D19; data-model.md, `invitation`). Plain endpoints, not sync mutations: invitations don't
// sync. Owners make and revoke them; the person with the token looks one up and accepts it.

/** How long an invitation can be used, from the day it is made or resent (D18). */
export const INVITATION_EXPIRES_IN_DAYS = 7;

/** The most addresses of one `POST /api/invitations`. */
export const INVITATION_MAX_EMAILS = 50;

/** The page the invitation link opens; the token is in the fragment, like the sign-in link's (ADR 0003). */
export const INVITATION_ACCEPT_PATH = '/invite';

/** The token of an invitation link: 32 random bytes as base64url (43 characters). */
export const invitationTokenSchema = z.string().regex(/^[\w-]{43}$/, 'Must be the token from the invitation link');

export const invitationKindSchema = z.enum(['email', 'link']);

export type InvitationKind = z.infer<typeof invitationKindSchema>;

/**
 * Where an invitation leads (F2 step 3): nothing set is the workspace, `teamId` a team, `projectId` a project. A
 * project's team is its own, so `teamId` may be left out then; when both are given they must agree.
 */
export const invitationScopeSchema = z.strictObject({
  teamId: z.uuid().optional(),
  projectId: z.uuid().optional(),
});

export type InvitationScope = z.infer<typeof invitationScopeSchema>;

/**
 * `POST /api/invitations`: invites addresses by email, as members unless `role` says otherwise (#700). Left out, a
 * resend keeps the role the pending invitation has. Each one is checked on its own (F2: "the rest of the list still
 * sends"), so the entries are plain strings here and the answer says what became of each.
 */
export const createEmailInvitationsSchema = z.strictObject({
  emails: z.array(z.string().max(1000)).min(1).max(INVITATION_MAX_EMAILS),
  role: workspaceRoleSchema.optional(),
  ...invitationScopeSchema.shape,
});

export type CreateEmailInvitations = z.infer<typeof createEmailInvitationsSchema>;

/** `POST /api/invitations/link`: a single-use link for the scope. It always invites a member. */
export const createLinkInvitationSchema = invitationScopeSchema;

export type CreateLinkInvitation = z.infer<typeof createLinkInvitationSchema>;

/** One invitation, as an owner sees it in a list of pending ones. Never carries the token or its hash. */
export const invitationSchema = z.object({
  id: z.uuid(),
  kind: invitationKindSchema,
  /** The invited address of an email invitation, null for a link. */
  email: z.string().nullable(),
  /** The role accepting gives. Always `member` for a link. */
  role: workspaceRoleSchema,
  teamId: z.uuid().nullable(),
  projectId: z.uuid().nullable(),
  invitedById: z.uuid(),
  expiresAt: timestampSchema,
  createdAt: timestampSchema,
});

export type Invitation = z.infer<typeof invitationSchema>;

/**
 * What became of one address of `POST /api/invitations`:
 * - `invited`: a new invitation, its email is queued.
 * - `resent`: the address already had a pending invitation for this scope; it now expires in 7 days and its email is
 *   queued again with a new link (the old link stops working once the new email is made).
 * - `invalid_email`: not an email address ("Invalid email").
 * - `already_in_scope`: a current member of this workspace, team or project ("Already in this team").
 * - `in_workspace`: a current member of the workspace but not of the team or project. No invitation: they are added
 *   directly with `team_member.add` or `project_member.add` (F2).
 */
export const invitationEmailStatusSchema = z.enum([
  'invited',
  'resent',
  'invalid_email',
  'already_in_scope',
  'in_workspace',
]);

export type InvitationEmailStatus = z.infer<typeof invitationEmailStatusSchema>;

export const createEmailInvitationsResultSchema = z.object({
  /** One entry per address sent, in the order sent. `email` is the address trimmed and lowercased when it is valid. */
  results: z.array(
    z.object({
      email: z.string(),
      status: invitationEmailStatusSchema,
      /** The invitation made or resent. Null when none was. */
      invitation: invitationSchema.nullable(),
      /** The address belongs to a member of another workspace, who can't join before leaving it (D19). */
      inOtherWorkspace: z.boolean(),
    }),
  ),
});

export type CreateEmailInvitationsResult = z.infer<typeof createEmailInvitationsResultSchema>;

/**
 * The answer to `POST /api/invitations/link`. `link` is shown once: only its hash is stored, so a lost link means a
 * new invitation.
 */
export const createLinkInvitationResultSchema = z.object({
  invitation: invitationSchema,
  link: z.url(),
});

export type CreateLinkInvitationResult = z.infer<typeof createLinkInvitationResultSchema>;

/** `GET /api/invitations`: the same scope filter, for the member list of a team or project. */
export const listInvitationsQuerySchema = invitationScopeSchema;

export type ListInvitationsQuery = z.infer<typeof listInvitationsQuerySchema>;

/** The pending invitations of the workspace (not accepted, not revoked, not expired), newest first. */
export const invitationListSchema = z.object({ invitations: z.array(invitationSchema) });

export type InvitationList = z.infer<typeof invitationListSchema>;

/** `DELETE /api/invitations/{invitationId}`. */
export const invitationParamsSchema = z.object({ invitationId: z.uuid() });

export type InvitationParams = z.infer<typeof invitationParamsSchema>;

/** `POST /api/invitations/lookup` and `POST /api/invitations/accept`: the token of the link or the email. */
export const invitationTokenBodySchema = z.strictObject({ token: invitationTokenSchema });

export type InvitationTokenBody = z.infer<typeof invitationTokenBodySchema>;

/**
 * What a person who holds the token of a pending invitation may see before they accept (F3 step 1): who invited them,
 * to which workspace, with which role (`owner` only for an email invitation, #700), and which team or project. Never the token, and the
 * invited address only as a hint (`n***@example.com`), enough to tell which account to sign in with.
 */
export const invitationDetailsSchema = z.object({
  kind: invitationKindSchema,
  workspace: z.object({ id: z.uuid(), name: z.string(), slug: z.string() }),
  role: workspaceRoleSchema,
  team: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  project: z.object({ id: z.uuid(), name: z.string(), prefix: projectPrefixSchema }).nullable(),
  invitedBy: z.object({ name: z.string().nullable(), email: z.string() }),
  /** The address of an email invitation with most of the first part hidden, null for a link. */
  emailHint: z.string().nullable(),
  expiresAt: timestampSchema,
});

export type InvitationDetails = z.infer<typeof invitationDetailsSchema>;

/**
 * The answer to a lookup, always 200 for a token that exists (an unknown one is 404 `not_found`):
 * - `pending`: it can be accepted.
 * - `wrong_account`: signed in, but with another address than the one an email invitation is for (D18).
 * - `blocked`: signed in, and a current member of another workspace (D19).
 * - `expired`, `revoked`, `used`: it can't be accepted; nothing else is said ("Ask the owner for a new invitation").
 *
 * `wrong_account` and `blocked` need a session: without one the answer is `pending`, and accepting says the rest.
 */
export const invitationLookupResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('pending'), invitation: invitationDetailsSchema }),
  z.object({ status: z.literal('wrong_account'), invitation: invitationDetailsSchema }),
  z.object({ status: z.literal('blocked'), invitation: invitationDetailsSchema }),
  z.object({ status: z.literal('expired') }),
  z.object({ status: z.literal('revoked') }),
  z.object({ status: z.literal('used') }),
]);

export type InvitationLookupResult = z.infer<typeof invitationLookupResultSchema>;

/**
 * The answer to accepting, always 200 for a token that exists. `accepted`: the person is now in the workspace and in
 * the team and project of the invitation. `workspace` is where to go; `projectId` is the page to land on (F3 step 4):
 * the invited project, or the team's Triage project for a team invitation, or null for the workspace only. The other
 * states are those of a lookup, and nothing changed.
 */
export const acceptInvitationResultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('accepted'),
    workspace: z.object({ id: z.uuid(), name: z.string(), slug: z.string() }),
    teamId: z.uuid().nullable(),
    projectId: z.uuid().nullable(),
  }),
  z.object({ status: z.literal('wrong_account') }),
  z.object({ status: z.literal('blocked') }),
  z.object({ status: z.literal('expired') }),
  z.object({ status: z.literal('revoked') }),
  z.object({ status: z.literal('used') }),
]);

export type AcceptInvitationResult = z.infer<typeof acceptInvitationResultSchema>;
