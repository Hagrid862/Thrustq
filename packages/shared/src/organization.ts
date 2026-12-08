import { z } from 'zod';
import { lengthBetween } from './text.js';

// Workspace, team, project and membership values (docs/architecture/data-model.md).
// The database checks are written from these, so a rule lives in one place.

/** The longest name of a workspace, team, project or person, in code points after trimming. */
export const NAME_MAX_LENGTH = 80;

/** A workspace, team, project or person name: 1–80 code points after trimming, storable as database text. */
export const nameSchema = lengthBetween(z.string().trim(), 1, NAME_MAX_LENGTH);

/** The `{workspace}` part of URLs. Fixed after creation. */
export const WORKSPACE_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;

export const workspaceSlugSchema = z.string().regex(WORKSPACE_SLUG_PATTERN);

/** The start of every issue ID in a project. Unique in the workspace and fixed after creation (D4, D15). */
export const PROJECT_PREFIX_PATTERN = /^[A-Z]{2,5}$/;

export const projectPrefixSchema = z.string().regex(PROJECT_PREFIX_PATTERN);

export const workspaceRoleSchema = z.enum(['owner', 'member']);

export type WorkspaceRole = z.infer<typeof workspaceRoleSchema>;

export const projectAccessSchema = z.enum(['public', 'private']);

export type ProjectAccess = z.infer<typeof projectAccessSchema>;
