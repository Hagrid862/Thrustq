import { type InitiativeStatus, initiativeStatusSchema } from '@thrustq/shared';

export const initiativeStatusNames: Record<InitiativeStatus, string> = {
  planned: 'Planned',
  active: 'Active',
  completed: 'Completed',
};

export const INITIATIVE_STATUSES = initiativeStatusSchema.options;
