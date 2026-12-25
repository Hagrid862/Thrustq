import { describeRepeat, ISSUE_TEMPLATE_LIMIT, type MutationArgs, type SyncRow } from '@thrustq/shared';
import { dueLabel } from '../board/format-due';
import { type Query, selectProjectViewers, selectTeams } from '../store/query';
import type { SyncEngine } from '../sync/engine';

// The Templates page (#703): the list as it is grouped, what a row says about its schedule, and the three changes.

export type TemplateGroup = {
  /** `null` for the workspace's own. */
  teamId: string | null;
  name: string;
  templates: SyncRow<'issue_template'>[];
};

/** The workspace's templates, then each team's, teams and templates by name. A group with none is left out. */
export function selectTemplateGroups(query: Query): TemplateGroup[] {
  const templates = [...query.rows('issue_template')].sort((a, b) => a.name.localeCompare(b.name));
  const groups = [
    { teamId: null as string | null, name: 'Workspace' },
    ...selectTeams(query).map((team) => ({ teamId: team.id as string | null, name: team.name })),
  ];
  return groups
    .map((group) => ({ ...group, templates: templates.filter((template) => template.team_id === group.teamId) }))
    .filter((group) => group.templates.length > 0);
}

/**
 * What a row says under the name: the schedule and its next date, or why none is made, then the project and the number
 * of sub-issues. Empty when there is nothing to say.
 */
export function templateSummary(query: Query, template: SyncRow<'issue_template'>): string {
  const project = template.project_id ? query.row('project', template.project_id) : undefined;
  const parts: string[] = [];
  const { repeat_unit: unit, repeat_every: every, repeat_next: next } = template;
  if (unit && every) {
    parts.push(describeRepeat(unit, every));
    // The job's own rules (data-model.md): it passes a date over for these two.
    if (project?.archived_at) parts.push('paused: the project is archived');
    else if (project && !selectProjectViewers(query, project.id).some((user) => user.id === template.repeat_by)) {
      parts.push("paused: the person who saved it can't see the project. Save it to take over");
    } else if (next) parts.push(`next ${dueLabel(next)}`);
  }
  if (project) parts.push(project.name);
  const count = template.sub_issues.length;
  if (count > 0) parts.push(count === 1 ? '1 sub-issue' : `${count} sub-issues`);
  return parts.join(' · ');
}

type TemplateMutation = 'issue_template.create' | 'issue_template.update' | 'issue_template.delete';

/**
 * Sends a change of a template and waits for the server's answer. `null` when it was applied, else what to say in the
 * dialog that asked. Never throws.
 */
export async function sendTemplateChange<N extends TemplateMutation>(
  engine: Pick<SyncEngine, 'mutate'>,
  name: N,
  args: MutationArgs<N>,
): Promise<string | null> {
  const failed = `Couldn’t ${name === 'issue_template.delete' ? 'delete' : 'save'} the template. Try again.`;
  try {
    const outcome = await (await engine.mutate(name, args)).settled;
    if (outcome.status === 'applied' || outcome.status === 'elsewhere') return null;
    if (outcome.status !== 'rejected') return failed;
    if (outcome.code === 'forbidden') return 'Only owners and admins can change a workspace template.';
    if (outcome.code === 'assignee_no_access') return 'An assignee can’t see the project. Pick someone else.';
    if (outcome.code === 'archived') return 'That project is archived. Pick another one.';
    // The form checks what it sends, so what is left of a refused new template is the limit.
    if (outcome.code === 'validation_failed' && name === 'issue_template.create') {
      return `A workspace holds at most ${ISSUE_TEMPLATE_LIMIT} templates. Delete one first.`;
    }
    if (outcome.code === 'not_found') return 'The template, its project or a label was deleted meanwhile.';
    return failed;
  } catch {
    return failed;
  }
}
