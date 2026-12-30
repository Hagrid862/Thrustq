/** How teams and sub-teams are listed (#715, docs/architecture/permissions.md). Plain TypeScript with no React. */

export type NestedTeam<Team> = {
  team: Team;
  /** A sub-team listed under its parent: drawn indented. */
  sub: boolean;
};

/**
 * The teams in the order they are listed: each one followed by its sub-teams, in the order they came in (by name). A
 * sub-team whose parent is not in the list (the person can't see it, or is not in it) stands on its own.
 */
export function nestTeams<Team extends { id: string; parent_id: string | null }>(
  teams: readonly Team[],
): NestedTeam<Team>[] {
  const listed = new Set(teams.map((team) => team.id));
  const top = teams.filter((team) => team.parent_id === null || !listed.has(team.parent_id));
  return top.flatMap((parent) => [
    { team: parent, sub: false },
    ...teams.filter((team) => team.parent_id === parent.id).map((team) => ({ team, sub: true })),
  ]);
}
