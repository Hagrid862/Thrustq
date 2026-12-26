import { type InitiativeStatus, type IssueStatus, initiativeStatusSchema } from '@thrustq/shared';

export const initiativeStatusNames: Record<InitiativeStatus, string> = {
  planned: 'Planned',
  active: 'Active',
  completed: 'Completed',
};

export const INITIATIVE_STATUSES = initiativeStatusSchema.options;

/** The issue status whose icon a status of an initiative borrows. */
export const initiativeStatusShapes: Record<InitiativeStatus, IssueStatus> = {
  planned: 'todo',
  active: 'in_progress',
  completed: 'done',
};
