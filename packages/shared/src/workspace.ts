import { z } from 'zod';
import {
  nameSchema,
  projectPrefixSchema,
  RESERVED_WORKSPACE_SLUGS,
  workspaceRoleSchema,
  workspaceSlugSchema,
} from './organization.js';

// Creating a workspace (F1, D17): `POST /api/workspaces`. A plain endpoint, not a sync mutation: it runs before the
// person has a local copy (data-model.md, "Plain endpoints, not mutations"). Renaming is the `workspace.rename`
// mutation.

/** The name of the Triage project every team gets (D8, D21). The owner can rename it later. */
export const TRIAGE_PROJECT_NAME = 'Triage';

/** The longest workspace slug (`WORKSPACE_SLUG_PATTERN`). */
export const WORKSPACE_SLUG_MAX_LENGTH = 40;

/**
 * The slug a workspace gets from its name when none is chosen: lowercase ASCII letters and digits, everything else a
 * single `-`, at most 40 characters. A name with nothing usable gives `workspace`; a reserved slug gets `-workspace`.
 * The API makes it unique; this is only the start.
 */
export function workspaceSlugFromName(name: string): string {
  const base = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, WORKSPACE_SLUG_MAX_LENGTH)
    .replace(/^-+|-+$/g, '');
  if (base === '') return 'workspace';
  return RESERVED_WORKSPACE_SLUGS.includes(base) ? `${base}-workspace` : base;
}

/**
 * The prefix of the first team's Triage project when none is chosen: the first three ASCII letters of the name,
 * uppercased (`Acme` → `ACM`), or `TRI` when the name has fewer than two. Fixed once the project exists (D15).
 */
export function projectPrefixFromName(name: string): string {
  const letters = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^A-Z]/g, '');
  return letters.length >= 2 ? letters.slice(0, 3) : 'TRI';
}

/**
 * `POST /api/workspaces`. Only `name` is asked for in F1; `slug` and `prefix` default to `workspaceSlugFromName` and
 * `projectPrefixFromName`. A chosen slug that is taken is refused (409); a default one is made unique.
 */
export const createWorkspaceSchema = z.strictObject({
  name: nameSchema,
  slug: workspaceSlugSchema.optional(),
  /** The prefix of the first team's Triage project (D15, D21). */
  prefix: projectPrefixSchema.optional(),
});

export type CreateWorkspace = z.infer<typeof createWorkspaceSchema>;

/** The answer to `POST /api/workspaces`: what was created. The rows themselves reach the client through sync. */
export const createdWorkspaceSchema = z.object({
  workspace: z.object({ id: z.uuid(), name: z.string(), slug: z.string(), role: workspaceRoleSchema }),
  team: z.object({ id: z.uuid(), name: z.string() }),
  triageProject: z.object({ id: z.uuid(), name: z.string(), prefix: z.string() }),
});

export type CreatedWorkspace = z.infer<typeof createdWorkspaceSchema>;
