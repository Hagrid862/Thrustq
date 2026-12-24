/**
 * The rules of the project overview that need no React (#696): the names of its values, the online mutations it sends
 * and what to tell the person when the server doesn't apply one.
 */
import {
  type MutationArgs,
  type MutationName,
  type ProjectStatus,
  projectHealthSchema,
  projectStatusSchema,
} from '@thrustq/shared';
import type { MutationOutcome, SyncEngine } from '../sync';

export const projectStatusNames: Record<ProjectStatus, string> = {
  backlog: 'Backlog',
  planned: 'Planned',
  in_progress: 'In Progress',
  paused: 'Paused',
  completed: 'Completed',
  canceled: 'Canceled',
};

export const PROJECT_STATUSES = projectStatusSchema.options;
export const PROJECT_HEALTHS = projectHealthSchema.options;

/** The mutations of the overview. All are online: the page shows what the server decided, with the pull that follows. */
export type OverviewMutation = Extract<
  MutationName,
  | 'project.set_overview'
  | 'project.unarchive'
  | 'milestone.create'
  | 'milestone.update'
  | 'milestone.delete'
  | 'project_update.create'
  | 'project_update.edit'
  | 'project_update.delete'
  | 'project_update_comment.create'
  | 'project_update_comment.edit'
  | 'project_update_comment.delete'
  | 'project_update_reaction.add'
  | 'project_update_reaction.remove'
>;

/** What each one was doing, for "Couldn't …". */
const actions: Record<OverviewMutation, string> = {
  'project.set_overview': 'save the change',
  'project.unarchive': 'unarchive the project',
  'milestone.create': 'add the milestone',
  'milestone.update': 'save the milestone',
  'milestone.delete': 'delete the milestone',
  'project_update.create': 'post the update',
  'project_update.edit': 'save the update',
  'project_update.delete': 'delete the update',
  'project_update_comment.create': 'post the comment',
  'project_update_comment.edit': 'save the comment',
  'project_update_comment.delete': 'delete the comment',
  'project_update_reaction.add': 'add the reaction',
  'project_update_reaction.remove': 'take off the reaction',
};

/**
 * What to tell the person when the server didn't apply their change. `null` for an applied one, and for one another
 * tab sent: its tab showed the notice.
 */
export function overviewFailureText(outcome: MutationOutcome, name: OverviewMutation): string | null {
  if (outcome.status === 'applied' || outcome.status === 'elsewhere') return null;
  if (outcome.status === 'rejected') {
    switch (outcome.code) {
      case 'not_found':
        return 'This no longer exists, or you can no longer see it.';
      case 'forbidden':
        return name === 'project.unarchive' ? 'Only owners can unarchive a project.' : 'You can’t change this.';
      case 'archived':
        return 'This project is archived. Nothing was changed.';
      case 'assignee_no_access':
        return 'That person can’t see this project.';
      case 'validation_failed':
        if (name === 'project.set_overview') return 'The target date can’t be before the start date.';
        break;
      default:
        break;
    }
  }
  return `Couldn’t ${actions[name]}. Try again.`;
}

/**
 * Sends one of the overview's mutations and waits for the server: `null` when it was applied, else what to say. Never
 * throws.
 */
export async function sendOverviewMutation<N extends OverviewMutation>(
  engine: Pick<SyncEngine, 'mutate'> | null,
  name: N,
  args: MutationArgs<N>,
): Promise<string | null> {
  if (!engine) return overviewFailureText({ status: 'dropped' }, name);
  try {
    const { settled } = await engine.mutate(name, args);
    return overviewFailureText(await settled, name);
  } catch {
    return overviewFailureText({ status: 'dropped' }, name);
  }
}

/** `YYYY-MM-DD` as "Dec 12, 2026", read as that calendar day wherever the browser is; `null` for no date. */
export function dayLabel(value: string | null): string | null {
  if (!value) return null;
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return null;
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(
    new Date(year, month - 1, day),
  );
}

/** "3 of 5 done (60%)"; "No issues" for nothing to count. */
export function progressSentence({ done, total }: { done: number; total: number }): string {
  if (total === 0) return 'No issues';
  return `${done} of ${total} done (${Math.round((done / total) * 100)}%)`;
}
