import { eq } from 'drizzle-orm';
import { project } from '../../database/schema.js';
import { changes } from '../change-writer.js';
import { type MutationHandler, MutationRejection } from '../mutation.js';
import { assertPersonCanSee, assertProjectNotArchived, lockVisibleProject } from './checks.js';

/**
 * `project.set_overview` (online): the description, icon, color, status, priority, lead and dates of a project, by
 * anyone who can see it. Only the fields sent are written, so two people changing different fields both win; the later
 * one wins a field they both change.
 *
 * Checks: the project visible (step 3), not archived (step 5), then `assignee_no_access` for a lead who can't see the
 * project, and `validation_failed` when the dates it would leave are the wrong way round (the arguments alone are
 * checked by their schema; this one is against the date the project has). Values it already has are a no-op.
 *
 * Lock order: the project row, then the lead's membership, then the change writer's counter.
 */
export const projectSetOverview: MutationHandler<'project.set_overview'> = async (args, context) => {
  const { tx } = context;
  const current = await lockVisibleProject(context, args.project_id);
  await assertProjectNotArchived(tx, args.project_id);
  if (args.lead_id != null && args.lead_id !== current.leadId) {
    await assertPersonCanSee(context, args.lead_id, args.project_id, "The lead can't see this project");
  }
  const startDate = args.start_date === undefined ? current.startDate : args.start_date;
  const targetDate = args.target_date === undefined ? current.targetDate : args.target_date;
  if (startDate !== null && targetDate !== null && targetDate < startDate) {
    throw new MutationRejection('validation_failed', 'The target date is before the start date');
  }

  const next = {
    description: args.description,
    icon: args.icon,
    color: args.color,
    status: args.status,
    priority: args.priority,
    leadId: args.lead_id,
    startDate: args.start_date,
    targetDate: args.target_date,
  };
  const changed = Object.entries(next).filter(
    ([key, value]) => value !== undefined && value !== current[key as keyof typeof next],
  );
  if (changed.length === 0) return {};

  await tx.update(project).set(Object.fromEntries(changed)).where(eq(project.id, args.project_id));
  await changes.upsert(tx, 'project', args.project_id);
  return {};
};
