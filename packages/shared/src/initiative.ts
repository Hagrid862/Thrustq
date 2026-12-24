import { z } from 'zod';

// Initiatives (#709): a goal of the workspace that groups projects. An initiative and its updates are the whole
// workspace's; which projects it holds is each project's own row, so only people who see a project learn that it
// belongs.

/** Where an initiative stands. A new one is planned. */
export const initiativeStatusSchema = z.enum(['planned', 'active', 'completed']);

export type InitiativeStatus = z.infer<typeof initiativeStatusSchema>;
