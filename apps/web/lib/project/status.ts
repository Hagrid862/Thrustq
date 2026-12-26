/** The names and the order of a project's status and health values, for everything that shows or filters them. */
import { type ProjectStatus, projectHealthSchema, projectStatusSchema } from '@thrustq/shared';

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
