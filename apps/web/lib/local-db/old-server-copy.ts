import type { PullChanges } from './confirmed-copy';
import type { LocalDatabase } from './schema';

/**
 * Whether `response` shows that the copy was downloaded from an API from before team statuses (#714), which happens
 * when a release puts `web` live before `api`. Such an API leaves out entities and columns it doesn't know, and later
 * pulls bring only what changes, so the copy stays without them until it is downloaded again.
 *
 * A team always has statuses where the API knows them, so a copy that holds a team and none of its statuses is from
 * before. The old API never answers a status or a `status_id`: this is `false` for as long as it runs, and nothing is
 * downloaded over and over. Asked before the response is applied: one status in it would make the team look complete.
 */
export async function copyIsFromBeforeStatuses(db: LocalDatabase, response: PullChanges): Promise<boolean> {
  const teams = new Set<string>();
  const projects = new Set<string>();
  for (const change of response.changes) {
    if (change.op !== 'upsert') continue;
    if (change.entity === 'team_status') teams.add(change.row.team_id);
    else if (change.entity === 'issue' && change.row.status_id !== null) projects.add(change.row.project_id);
  }
  if (teams.size === 0 && projects.size === 0) return false;
  for (const project of await db.project.bulkGet([...projects])) if (project) teams.add(project.team_id);
  // A team the copy doesn't hold yet comes whole, with its statuses, in this response.
  const held = (await db.team.bulkGet([...teams])).flatMap((team) => (team ? [team.id] : []));
  const counts = await Promise.all(held.map((team) => db.team_status.where('team_id').equals(team).count()));
  return counts.includes(0);
}
