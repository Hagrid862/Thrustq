// Issue templates and recurring issues (#703; data-model.md, "issue_template"). A template is a named preset of an
// issue and its sub-issues, of the whole workspace or of one team. A team template with a project may repeat: a job
// creates its issues on the dates of the schedule. Dates are UTC days (`YYYY-MM-DD`).
import { z } from 'zod';
import { addDays } from './cycle.js';
import { estimateSchema } from './estimate.js';
import { ISSUE_TITLE_MAX_LENGTH } from './issue.js';
import { issuePrioritySchema } from './issue-priority.js';
import { issueStatusSchema, workflowStatusSchema } from './issue-status.js';
import {
  dateSchema,
  syncNameSchema,
  textSchema,
  titleSchema,
  uniqueList,
  uuid7Schema,
  uuidSchema,
} from './sync/types.js';
import { lengthBetween } from './text.js';

/** Templates one workspace may hold. */
export const ISSUE_TEMPLATE_LIMIT = 200;
/** Sub-issues one template may hold. */
export const TEMPLATE_SUB_ISSUE_LIMIT = 20;
/** The longest "due N days after it is created". */
export const TEMPLATE_DUE_IN_DAYS_MAX = 365;
/** The longest step of a schedule: every 99 days, weeks, months or years. */
export const TEMPLATE_REPEAT_EVERY_MAX = 99;
/** The earliest day a schedule counts from. A year typed with two digits is no start of a schedule. */
export const TEMPLATE_REPEAT_FROM_MIN = '1970-01-01';

export const repeatUnitSchema = z.enum(['day', 'week', 'month', 'year']);
export type RepeatUnit = z.infer<typeof repeatUnitSchema>;

/** A schedule: every `every` units, counted from the day `from`. */
export const templateRepeatSchema = z.strictObject({
  unit: repeatUnitSchema,
  every: z.int().min(1).max(TEMPLATE_REPEAT_EVERY_MAX),
  from: dateSchema.refine((day) => day >= TEMPLATE_REPEAT_FROM_MIN, 'The schedule starts in 1970 or later'),
});
export type TemplateRepeat = z.infer<typeof templateRepeatSchema>;

/** A sub-issue of a template, as a mutation takes it. */
export const templateSubIssueSchema = z.strictObject({
  title: titleSchema,
  description: textSchema,
  // A template presets work, so never `triage` or `duplicate`.
  status: workflowStatusSchema.nullable(),
  /** A status of the template's team inside `status`. Left out by a client from before it. */
  status_id: uuidSchema.nullable().optional(),
  priority: issuePrioritySchema.nullable(),
  estimate: estimateSchema.nullable(),
  assignee_id: uuidSchema.nullable(),
  label_ids: uniqueList(uuidSchema),
});
export type TemplateSubIssue = z.infer<typeof templateSubIssueSchema>;

/** A sub-issue of a template on a synced row: unknown keys are dropped, as on every row. */
export const templateSubIssueRowSchema = z.object({
  title: z.string(),
  description: z.string(),
  status: issueStatusSchema.nullable(),
  status_id: uuidSchema.nullable().optional(),
  priority: issuePrioritySchema.nullable(),
  estimate: z.int().nullable(),
  assignee_id: uuidSchema.nullable(),
  label_ids: z.array(uuidSchema),
});

/**
 * What a person edits of a template. Every field is sent, on create and on update: an update replaces the template.
 * `title` may be empty (the person types it when they use the template); `null` in `status`, `priority` or `estimate`
 * presets nothing. An estimate is used where the team's scale has it, else left out.
 */
const templateFields = {
  name: syncNameSchema,
  title: lengthBetween(z.string().trim(), 0, ISSUE_TITLE_MAX_LENGTH),
  description: textSchema,
  status: workflowStatusSchema.nullable(),
  /**
   * A status of the team, whose category wins over `status`. A template of the workspace has no team, so none. A client
   * from before it leaves the key out: the template keeps the status it has while `status` still names its category.
   */
  status_id: uuidSchema.nullable().optional(),
  priority: issuePrioritySchema.nullable(),
  estimate: estimateSchema.nullable(),
  assignee_id: uuidSchema.nullable(),
  label_ids: uniqueList(uuidSchema),
  project_id: uuidSchema.nullable(),
  due_in_days: z.int().min(0).max(TEMPLATE_DUE_IN_DAYS_MAX).nullable(),
  sub_issues: z.array(templateSubIssueSchema).max(TEMPLATE_SUB_ISSUE_LIMIT),
  repeat: templateRepeatSchema.nullable(),
};

const needsProject = (args: { repeat: unknown; project_id: string | null }) =>
  args.repeat === null || args.project_id !== null;
const NEEDS_PROJECT = { message: 'A repeating template needs a project', path: ['project_id'] };

/** `issue_template.create`. `team_id` null is a template of the whole workspace, which names no project. */
export const createIssueTemplateSchema = z
  .strictObject({ id: uuid7Schema, team_id: uuidSchema.nullable(), ...templateFields })
  .refine(needsProject, NEEDS_PROJECT)
  .refine((args) => args.project_id === null || args.team_id !== null, {
    message: 'A workspace template names no project',
    path: ['project_id'],
  });

/** `issue_template.update`. A template stays in the workspace or team it was made in. */
export const updateIssueTemplateSchema = z
  .strictObject({ template_id: uuidSchema, ...templateFields })
  .refine(needsProject, NEEDS_PROJECT);

export type IssueTemplateFields = Omit<z.output<typeof updateIssueTemplateSchema>, 'template_id'>;

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** `date` moved by whole months, on the same day of the month, or the month's last day when it is shorter. */
function addMonths(date: string, months: number): string {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  const total = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(total / 12);
  const targetMonth = total - targetYear * 12;
  const last = new Date(0);
  // Day 0 of the next month is the last day of this one. `setUTCFullYear` keeps years below 100 as they are.
  last.setUTCFullYear(targetYear, targetMonth + 1, 0);
  const pad = (value: number, length: number) => String(value).padStart(length, '0');
  return `${pad(targetYear, 4)}-${pad(targetMonth + 1, 2)}-${pad(Math.min(day, last.getUTCDate()), 2)}`;
}

/**
 * The date of the `n`-th issue of a schedule, from 0. Counted from `from` each time, so a monthly schedule that began on
 * the 31st is on the 31st again after a shorter month.
 */
export function occurrenceOn({ from, unit, every }: TemplateRepeat, n: number): string {
  if (unit === 'day') return addDays(from, n * every);
  if (unit === 'week') return addDays(from, n * every * 7);
  return addMonths(from, n * every * (unit === 'year' ? 12 : 1));
}

/** The index of the last date on or before `date`, or -1 before the first. */
function indexOnOrBefore(repeat: TemplateRepeat, date: string): number {
  if (date < repeat.from) return -1;
  const { unit, every, from } = repeat;
  if (unit === 'day' || unit === 'week') {
    return Math.floor(daysBetween(from, date) / (every * (unit === 'week' ? 7 : 1)));
  }
  const [fromYear = 0, fromMonth = 1] = from.split('-').map(Number);
  const [year = 0, month = 1] = date.split('-').map(Number);
  let n = Math.floor(((year - fromYear) * 12 + month - fromMonth) / (every * (unit === 'year' ? 12 : 1)));
  while (n > 0 && occurrenceOn(repeat, n) > date) n--;
  return n;
}

/** The last date of the schedule on or before `date`, or null before the first. */
export function lastOccurrenceOnOrBefore(repeat: TemplateRepeat, date: string): string | null {
  const n = indexOnOrBefore(repeat, date);
  return n < 0 ? null : occurrenceOn(repeat, n);
}

/** The first date of the schedule on or after `date`. */
export function firstOccurrenceOnOrAfter(repeat: TemplateRepeat, date: string): string {
  if (date <= repeat.from) return repeat.from;
  return occurrenceOn(repeat, indexOnOrBefore(repeat, addDays(date, -1)) + 1);
}

/**
 * The next date of a schedule that was just set or changed on `today`: from today on, and after the last date the
 * template already made an issue for, so changing a schedule doesn't make a second issue for the same day.
 */
export function nextRepeatDate(repeat: TemplateRepeat, today: string, lastMade: string | null): string {
  const after = lastMade === null ? null : addDays(lastMade, 1);
  return firstOccurrenceOnOrAfter(repeat, after !== null && after > today ? after : today);
}

/** "Every day", "Every 2 weeks". */
export function describeRepeat(unit: RepeatUnit, every: number): string {
  return every === 1 ? `Every ${unit}` : `Every ${every} ${unit}s`;
}
