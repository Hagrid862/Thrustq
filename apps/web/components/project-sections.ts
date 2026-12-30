import { projectLabel, sharedProjectNames } from '../lib/project/labels';
import type { MoveTargets } from '../lib/store';
import type { PickerSection } from './picker';

/**
 * The projects an issue can move to (F14) as picker sections, one per team. Every team has a Triage project, so a bare
 * name can name two rows: those get the team's name. The issue page's menu, the commands, the bulk bar and the create
 * issue form list these. `online` false disables every row.
 */
export function projectSections(targets: readonly MoveTargets[], online: boolean): PickerSection[] {
  const shared = sharedProjectNames(targets.flatMap(({ projects }) => projects));
  return targets.map(({ team, projects }) => ({
    id: team.id,
    label: team.name,
    items: projects.map((p) => ({
      value: p.id,
      label: projectLabel(p, shared, team.name),
      keywords: [p.prefix, team.name],
      disabled: !online,
    })),
  }));
}
