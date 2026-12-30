/**
 * How projects are named where several are listed without their teams: every team has a Triage project, so a name two
 * of them share gets its team's, as in the project picker.
 */

type Named = { name: string; team_id: string };

/** The names more than one of `projects` has. */
export function sharedProjectNames(projects: readonly Named[]): string[] {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const { name } of projects) (seen.has(name) ? shared : seen).add(name);
  return [...shared].sort();
}

export function projectLabel(project: Named, shared: readonly string[], teamName: string | undefined): string {
  return teamName && shared.includes(project.name) ? `${project.name} (${teamName})` : project.name;
}
