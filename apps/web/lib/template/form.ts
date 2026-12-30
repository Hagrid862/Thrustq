import {
  createIssueTemplateSchema,
  type IssuePriority,
  type IssueStatus,
  type IssueTemplateFields,
  type RepeatUnit,
  type SyncRow,
  TEMPLATE_REPEAT_FROM_MIN,
  utcDate,
} from '@thrustq/shared';

// The editor of a template (#703) as the person types it, and the values it sends.

export type PresetForm = {
  title: string;
  description: string;
  status: IssueStatus | null;
  /** A status of the template's team inside `status` (#775), or `null` for the category's first. */
  statusId: string | null;
  priority: IssuePriority | null;
  estimate: number | null;
  assigneeId: string | null;
  labelIds: readonly string[];
};

/** `key` names the row on screen: sub-issues have no ID of their own. */
export type SubIssueForm = PresetForm & { key: number };

export type TemplateForm = PresetForm & {
  name: string;
  teamId: string | null;
  projectId: string | null;
  /** As typed: empty means no due date. */
  dueInDays: string;
  subIssues: SubIssueForm[];
  repeats: boolean;
  every: string;
  unit: RepeatUnit;
  from: string;
};

export const emptyPreset = (): PresetForm => ({
  title: '',
  description: '',
  status: null,
  statusId: null,
  priority: null,
  estimate: null,
  assigneeId: null,
  labelIds: [],
});

export function formOf(template: SyncRow<'issue_template'> | null, teamId: string | null): TemplateForm {
  const preset = (row: {
    title: string;
    description: string;
    status: IssueStatus | null;
    status_id?: string | null;
    priority: IssuePriority | null;
    estimate: number | null;
    assignee_id: string | null;
    label_ids: string[];
  }): PresetForm => ({
    title: row.title,
    description: row.description,
    status: row.status,
    statusId: row.status_id ?? null,
    priority: row.priority,
    estimate: row.estimate,
    assigneeId: row.assignee_id,
    labelIds: row.label_ids,
  });
  return {
    ...(template ? preset(template) : emptyPreset()),
    name: template?.name ?? '',
    teamId: template ? template.team_id : teamId,
    projectId: template?.project_id ?? null,
    dueInDays: template?.due_in_days?.toString() ?? '',
    subIssues: template?.sub_issues.map((sub, key) => ({ ...preset(sub), key })) ?? [],
    repeats: Boolean(template?.repeat_unit),
    every: template?.repeat_every?.toString() ?? '1',
    unit: template?.repeat_unit ?? 'week',
    from: template?.repeat_from ?? utcDate(new Date()),
  };
}

const presetFields = (preset: PresetForm) => ({
  title: preset.title,
  description: preset.description,
  status: preset.status,
  status_id: preset.statusId,
  priority: preset.priority,
  estimate: preset.estimate,
  assignee_id: preset.assigneeId,
  label_ids: [...preset.labelIds],
});

/**
 * The form with nobody assigned who can't be picked any more (they left, or lost the project): their chip already reads
 * "Unassigned", and the server refuses to save them.
 */
export function onlyAssignable(form: TemplateForm, people: readonly { id: string }[]): TemplateForm {
  const can = new Set(people.map((user) => user.id));
  const kept = (id: string | null) => (id !== null && can.has(id) ? id : null);
  return {
    ...form,
    assigneeId: kept(form.assigneeId),
    subIssues: form.subIssues.map((sub) => ({ ...sub, assigneeId: kept(sub.assigneeId) })),
  };
}

/**
 * The form without a status the team no longer has: the category stays. `rows` are the statuses of the form's team; with
 * none on this device, nothing is known and nothing is taken off.
 */
export function onlyKnownStatuses(form: TemplateForm, rows: readonly { id: string }[]): TemplateForm {
  if (rows.length === 0) return form;
  const has = new Set(rows.map((row) => row.id));
  const kept = (id: string | null) => (id !== null && has.has(id) ? id : null);
  return {
    ...form,
    statusId: kept(form.statusId),
    subIssues: form.subIssues.map((sub) => ({ ...sub, statusId: kept(sub.statusId) })),
  };
}

/** A whole number typed into a field, or `NaN`. */
const whole = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : Number.NaN);

export type TemplateProblems = Partial<Record<'name' | 'dueInDays' | 'subIssues' | 'project' | 'repeat', string>>;

/** The values to send, or what to say by the fields that keep the form from being sent. */
export function fieldsOf(form: TemplateForm): { fields: IssueTemplateFields } | { problems: TemplateProblems } {
  const problems: TemplateProblems = {};
  if (form.name.trim() === '') problems.name = 'Enter a name.';
  else if ([...form.name.trim()].length > 80) problems.name = 'Use 80 characters or fewer.';
  const due = form.dueInDays.trim() === '' ? null : whole(form.dueInDays);
  if (due !== null && !(due <= 365)) problems.dueInDays = 'Enter a number from 0 to 365.';
  if (form.subIssues.some((sub) => sub.title.trim() === '')) problems.subIssues = 'Give every sub-issue a title.';
  const every = whole(form.every);
  if (form.repeats) {
    if (form.projectId === null) problems.project = 'Pick the project the issue is made in.';
    if (!(every >= 1 && every <= 99)) problems.repeat = 'Repeat every 1 to 99.';
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(form.from)) problems.repeat = 'Pick the day it starts.';
    else if (form.from < TEMPLATE_REPEAT_FROM_MIN) problems.repeat = 'Start in 1970 or later.';
  }
  if (Object.keys(problems).length > 0) return { problems };
  const parsed = createIssueTemplateSchema.safeParse({
    // The ID is the caller's: this one only satisfies the schema, which is dropped below.
    id: '00000000-0000-7000-8000-000000000000',
    team_id: form.teamId,
    name: form.name,
    ...presetFields(form),
    project_id: form.projectId,
    due_in_days: due,
    sub_issues: form.subIssues.map(presetFields),
    repeat: form.repeats ? { unit: form.unit, every, from: form.from } : null,
  });
  if (!parsed.success) return { problems: { name: 'Something here is too long.' } };
  const { id: _id, team_id: _team, ...fields } = parsed.data;
  return { fields };
}
