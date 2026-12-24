import { z } from 'zod';
import { lengthBetween } from './text.js';

// Workspace, team, project and membership values (docs/architecture/data-model.md).
// The database checks are written from these, so a rule lives in one place.

/** The longest name of a workspace, team, project or person, in code points after trimming. */
export const NAME_MAX_LENGTH = 80;

/** A workspace, team, project or person name: 1–80 code points after trimming, storable as database text. */
export const nameSchema = lengthBetween(z.string().trim(), 1, NAME_MAX_LENGTH);

/** Line breaks, other control characters, and the characters that change the direction of the text around them. */
const BREAKS_A_LINE = /[\p{Cc}\p{Bidi_Control}\u2028\u2029]/u;

/**
 * Characters that draw nothing: the ones Unicode says to ignore (zero-width space and joiners, fillers) and the empty
 * Braille pattern. Some of the fillers are letters, so they are taken out before looking for one.
 */
const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\u2800]/gu;

/**
 * The display name a person gives themselves: a name on one line, with something to see in it. It is printed inside
 * lines of text others read (lists, the copied prompt, tool output), so a line break, another control character or a
 * direction override can't be part of it. A name of invisible characters only would show the person as blank, where no
 * name shows their email address.
 */
export const personNameSchema = nameSchema
  .refine((value) => !BREAKS_A_LINE.test(value), 'Must be one line without control characters')
  .refine((value) => /[\p{L}\p{N}\p{P}\p{S}]/u.test(value.replace(INVISIBLE, '')), 'Must have a visible character');

/** The `{workspace}` part of URLs. Fixed after creation. */
export const WORKSPACE_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;

/**
 * First path segments the web app uses for itself (`apps/web/lib/routes.ts`). A workspace with one of these
 * slugs could not be reached, so a new workspace can't take them.
 */
export const RESERVED_WORKSPACE_SLUGS: readonly string[] = [
  'api',
  'create-workspace',
  'dev',
  'invite',
  'sign-in',
  'unsubscribe',
  '_next',
];

export const workspaceSlugSchema = z
  .string()
  .regex(WORKSPACE_SLUG_PATTERN)
  .refine((slug) => !RESERVED_WORKSPACE_SLUGS.includes(slug), 'This address is reserved');

/** The start of every issue ID in a project. Unique in the workspace and fixed after creation (D4, D15). */
export const PROJECT_PREFIX_PATTERN = /^[A-Z]{2,5}$/;

export const projectPrefixSchema = z.string().regex(PROJECT_PREFIX_PATTERN);

/** docs/architecture/permissions.md says what each role sees and may do. */
export const workspaceRoleSchema = z.enum(['owner', 'admin', 'member', 'guest']);

export type WorkspaceRole = z.infer<typeof workspaceRoleSchema>;

/** Owners and admins manage the workspace: its people, teams, projects and labels. */
export function isWorkspaceAdmin(role: WorkspaceRole | null | undefined): boolean {
  return role === 'owner' || role === 'admin';
}

/**
 * Whether someone with the role `actor` may give `role`, or change or remove a person who has it: an owner any role,
 * an admin any but `owner`, nobody else.
 */
export function canManageRole(actor: WorkspaceRole | null | undefined, role: WorkspaceRole): boolean {
  return actor === 'owner' || (actor === 'admin' && role !== 'owner');
}

/** `public`: every member of the workspace except guests sees the team. `private`: its members and the owners. */
export const teamAccessSchema = z.enum(['public', 'private']);

export type TeamAccess = z.infer<typeof teamAccessSchema>;

export const projectAccessSchema = z.enum(['public', 'private']);

export type ProjectAccess = z.infer<typeof projectAccessSchema>;

/** How long a deleted workspace can still be kept before its data is removed (#700). */
export const WORKSPACE_DELETION_GRACE_DAYS = 14;
