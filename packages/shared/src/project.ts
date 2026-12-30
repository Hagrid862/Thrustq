import { z } from 'zod';
import { uniqueList, uuidSchema } from './sync/types.js';

/** Where a project stands (the overview of a project). A new project is in the backlog. */
export const projectStatusSchema = z.enum(['backlog', 'planned', 'in_progress', 'paused', 'completed', 'canceled']);

export type ProjectStatus = z.infer<typeof projectStatusSchema>;

/** How a project is going, said by a project update. The newest update is the project's health. */
export const projectHealthSchema = z.enum(['on_track', 'at_risk', 'off_track']);

export type ProjectHealth = z.infer<typeof projectHealthSchema>;

/** The icons a project can have. The web draws each with the Tabler icon of the same name. */
export const projectIconSchema = z.enum([
  'folder',
  'rocket',
  'target',
  'flag',
  'star',
  'bolt',
  'bulb',
  'bug',
  'code',
  'database',
  'globe',
  'device-mobile',
  'shield',
  'tool',
  'chart-bar',
  'users',
]);

export type ProjectIcon = z.infer<typeof projectIconSchema>;

// Projects (F5, F15). Creating, renaming, changing the access and the members of a project are sync mutations
// (`project.create`, `project.rename`, `project.set_access`, `project_member.add`, `project_member.remove`); the
// confirm dialog of an access change, and the one of a member's removal, ask a plain endpoint first what the change
// would do.

/** `POST /api/projects/{projectId}/access-impact`. */
export const projectParamsSchema = z.object({ projectId: z.uuid() });

export type ProjectParams = z.infer<typeof projectParamsSchema>;

/**
 * The body of `POST /api/projects/{projectId}/access-impact`: the arguments of `project.set_access` besides the
 * project, so the dialog sends the very change it will push. `member_ids` is who stays, required when going private.
 */
export const projectAccessImpactRequestSchema = z.discriminatedUnion('access', [
  z.strictObject({ access: z.literal('public') }),
  z.strictObject({ access: z.literal('private'), member_ids: uniqueList(uuidSchema, 500) }),
]);

export type ProjectAccessImpactRequest = z.infer<typeof projectAccessImpactRequestSchema>;

/**
 * What `project.set_access` would do now, for its confirm dialog (F5: "Ana and Ben will lose access. 12 issues will be
 * unassigned."). Both empty / zero when the access doesn't change, and when going public: nobody loses access then.
 */
export const projectAccessImpactSchema = z.object({
  /** The people who see the project now and wouldn't after the change, in id order. Owners always see it. */
  lostAccessUserIds: z.array(z.uuid()),
  /** The issues that would be unassigned, each with an Activity entry (D9). */
  unassignedIssues: z.number().int().nonnegative(),
});

export type ProjectAccessImpact = z.infer<typeof projectAccessImpactSchema>;

/** `GET /api/projects/{projectId}/members/{userId}/removal-impact`. */
export const projectMemberParamsSchema = z.object({ projectId: z.uuid(), userId: z.uuid() });

export type ProjectMemberParams = z.infer<typeof projectMemberParamsSchema>;

/**
 * What `project_member.remove` would do now, for its confirm dialog (F15: "Ana will lose access to Web. 12 issues
 * assigned to Ana will be unassigned."). Zero for someone who isn't a member of the project, and for an owner, who
 * keeps seeing it.
 */
export const projectMemberRemovalImpactSchema = z.object({
  /** The issues that would be unassigned, each with an Activity entry (D9). */
  unassignedIssues: z.number().int().nonnegative(),
});

export type ProjectMemberRemovalImpact = z.infer<typeof projectMemberRemovalImpactSchema>;
