import { z } from 'zod';

// Teams (F4, F15). Creating, renaming and changing the members are sync mutations (`team.create`, `team.rename`,
// `team_member.add`, `team_member.remove`); the remove dialog asks a plain endpoint first what the removal would do.

/** `GET /api/teams/{teamId}/members/{userId}/removal-impact`. */
export const teamMemberParamsSchema = z.object({ teamId: z.uuid(), userId: z.uuid() });

export type TeamMemberParams = z.infer<typeof teamMemberParamsSchema>;

/**
 * What `team_member.remove` would do now, for its confirm dialog (F15: "Ana will lose access to 3 projects. 12 issues
 * assigned to Ana will be unassigned."). Both zero for someone who isn't in the team, or who keeps seeing everything
 * (an owner).
 */
export const teamMemberRemovalImpactSchema = z.object({
  /** The team's projects the person would no longer see, public and private. */
  lostProjects: z.number().int().nonnegative(),
  /** The issues that would be unassigned, each with an Activity entry (D9). */
  unassignedIssues: z.number().int().nonnegative(),
});

export type TeamMemberRemovalImpact = z.infer<typeof teamMemberRemovalImpactSchema>;
