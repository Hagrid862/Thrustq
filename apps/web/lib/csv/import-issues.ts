/**
 * The CSV import (#712, docs/guides/csv.md): what a file of Thrustq, Asana, Trello or anything with a title column
 * becomes. Pure: the dialog shows the plan and sends its mutations, which the server checks like any others.
 */
import {
  codePointLength,
  dateSchema,
  ESTIMATE_SCALE_VALUES,
  type EstimateScale,
  estimateLabel,
  fold,
  ISSUE_TITLE_MAX_LENGTH,
  type IssuePriority,
  type IssueStatus,
  type LabelColor,
  MARKDOWN_MAX_LENGTH,
  type SyncRow,
} from '@thrustq/shared';
import { withLabel } from '../issue/label-groups';
import type { MutationRequest } from '../sync/engine';
import { parseCsv, unguardCell } from './csv';

export const IMPORT_MAX_BYTES = 2 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 500;
export const IMPORT_MAX_COLUMNS = 100;
export const IMPORT_MAX_NEW_LABELS = 50;
const MAX_LABELS_PER_ISSUE = 20;
/** `NAME_MAX_LENGTH` of the server's names. */
const LABEL_NAME_MAX = 80;
/** A status column with more values than this is not a status column: no choice per value is offered. */
export const MAX_STATUS_VALUES = 30;

export type CsvFile = { headers: string[]; rows: string[][] };

export type ImportField =
  | 'title'
  | 'description'
  | 'status'
  | 'priority'
  | 'assignee'
  | 'labels'
  | 'due_date'
  | 'estimate'
  | 'id'
  | 'parent';

/** The column of each field, or `null` for none. */
export type Mapping = Record<ImportField, number | null>;

/** What each field is called, and the column names it is found by, the best first. */
export const IMPORT_FIELDS: readonly { field: ImportField; label: string; names: readonly string[] }[] = [
  { field: 'title', label: 'Title', names: ['title', 'card name', 'name', 'summary', 'task name', 'subject'] },
  { field: 'description', label: 'Description', names: ['description', 'card description', 'notes', 'body'] },
  { field: 'status', label: 'Status', names: ['status', 'section/column', 'list name', 'state', 'section', 'list'] },
  { field: 'priority', label: 'Priority', names: ['priority'] },
  {
    field: 'assignee',
    label: 'Assignee',
    names: ['assignee email', 'assignee', 'members', 'member names', 'assigned to'],
  },
  { field: 'labels', label: 'Labels', names: ['labels', 'tags', 'label'] },
  { field: 'due_date', label: 'Due date', names: ['due date', 'due', 'due on', 'deadline'] },
  { field: 'estimate', label: 'Estimate', names: ['estimate', 'story points', 'points'] },
  { field: 'id', label: 'ID (for sub-issues)', names: ['id', 'task id', 'card id', 'issue key', 'key'] },
  { field: 'parent', label: 'Parent issue', names: ['parent', 'parent task', 'parent issue', 'parent id'] },
];

const fileError = (message: string) => ({ error: message });

/** The header and rows of a file, or why it can't be imported. */
export function readCsv(text: string): CsvFile | { error: string } {
  const parsed = parseCsv(text);
  if (!parsed) return fileError('A quoted cell is never closed. Export the file again as CSV.');
  const [headers, ...rows] = parsed;
  if (!headers || rows.length === 0) return fileError('The file has no rows under its header line.');
  if (headers.length > IMPORT_MAX_COLUMNS) return fileError(`The file has more than ${IMPORT_MAX_COLUMNS} columns.`);
  if (rows.length > IMPORT_MAX_ROWS) {
    return fileError(`The file has ${rows.length} rows. Import at most ${IMPORT_MAX_ROWS} at a time.`);
  }
  return { headers: headers.map((header) => header.trim()), rows };
}

const columnOf = (headers: readonly string[], names: readonly string[]): number | null => {
  const lower = headers.map((header) => header.toLowerCase());
  for (const name of names) {
    const at = lower.indexOf(name);
    if (at >= 0) return at;
  }
  return null;
};

export function guessMapping(headers: readonly string[]): Mapping {
  return Object.fromEntries(IMPORT_FIELDS.map(({ field, names }) => [field, columnOf(headers, names)])) as Mapping;
}

const words = (value: string) =>
  fold(value)
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

function lookup<T>(table: readonly (readonly [T, string])[]): (value: string) => T | null {
  const byWords = new Map(table.flatMap(([result, names]) => names.split('|').map((name) => [name, result] as const)));
  return (value) => byWords.get(words(value)) ?? null;
}

const guessStatus = lookup<IssueStatus>([
  ['backlog', 'backlog|icebox|ideas|triage'],
  ['todo', 'todo|to do|open|new|next|up next|planned'],
  ['in_progress', 'in progress|doing|started|in development|wip|active'],
  ['in_review', 'in review|review|code review|qa|testing'],
  ['done', 'done|complete|completed|closed|resolved|shipped|finished'],
  ['canceled', 'canceled|cancelled|wont do|wont fix|duplicate'],
]);

const guessPriority = lookup<IssuePriority>([
  ['urgent', 'urgent|highest|critical|blocker|p0'],
  ['high', 'high|p1'],
  ['medium', 'medium|normal|p2'],
  ['low', 'low|lowest|minor|p3|p4'],
]);

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function day(year: number, month: number, date: number): string | null {
  const at = new Date(Date.UTC(year, month - 1, date));
  if (at.getUTCFullYear() !== year || at.getUTCMonth() !== month - 1 || at.getUTCDate() !== date) return null;
  const text = at.toISOString().slice(0, 10);
  return dateSchema.safeParse(text).success ? text : null;
}

/**
 * `YYYY-MM-DD` of a date cell, or `null` when it can't be told: a month by its name, or slashed numbers only when one
 * of them can't be a month (`3/4/2026` is two different days).
 */
export function readDate(value: string): string | null {
  const text = value.trim();
  // A time with its zone (Trello): the day it is here, which is the one the person saw.
  if (/^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:?\d\d)$/.test(text)) {
    const at = new Date(text);
    return Number.isNaN(at.getTime()) ? null : day(at.getFullYear(), at.getMonth() + 1, at.getDate());
  }
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ].*)?$/.exec(text);
  if (iso) return day(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  // "4 May 2026", "04/May/26" (Jira) and "May 4, 2026".
  const named =
    /^(\d{1,2})[ /-]([a-z]{3,})[ /-](\d{2}|\d{4})\b/i.exec(text) ?? /^([a-z]{3,}) (\d{1,2}),? (\d{4})\b/i.exec(text);
  if (named) {
    const [, first = '', second = '', year = ''] = named;
    const dayFirst = /^\d/.test(first);
    const month = MONTHS.indexOf((dayFirst ? second : first).slice(0, 3).toLowerCase()) + 1;
    return month === 0
      ? null
      : day(Number(year) + (year.length === 2 ? 2000 : 0), month, Number(dayFirst ? first : second));
  }
  const slashed = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b/.exec(text);
  if (!slashed) return null;
  const [first, second, year] = [Number(slashed[1]), Number(slashed[2]), Number(slashed[3])];
  if (first > 12) return day(year, second, first);
  if (second > 12 || first === second) return day(year, first, second);
  return null;
}

/** Trello writes a label as `Bug (red)`: its colour, as one of ours. */
const TRELLO_COLORS: Readonly<Record<string, LabelColor>> = {
  green: 'green',
  lime: 'green',
  yellow: 'orange',
  orange: 'orange',
  red: 'red',
  pink: 'red',
  purple: 'purple',
  black: 'purple',
  blue: 'blue',
  sky: 'blue',
};

function cut(value: string, max: number): string {
  return codePointLength(value) <= max ? value : [...value].slice(0, max).join('');
}

/** Text the server stores: no U+0000 and no half of a character. */
const storable = (value: string) => value.replaceAll('\u0000', '').toWellFormed();

function labelOfText(text: string, known: ReadonlyMap<string, unknown>): { name: string; color: LabelColor } | null {
  // Spaces first: the Trello pattern takes quadratic time on a long run of them.
  const clean = text.replace(/\s+/g, ' ').trim();
  // A label that is there under the whole text, such as `Priority (Blue)`, is that one and no Trello colour.
  const trello = known.has(clean.toLowerCase()) ? null : /^(.*?)\s*\(([a-z]+)(?:_(?:light|dark))?\)$/i.exec(clean);
  const colorName = (trello?.[2] ?? '').toLowerCase();
  const color = Object.hasOwn(TRELLO_COLORS, colorName) ? TRELLO_COLORS[colorName] : undefined;
  const name = cut(color ? (trello?.[1] ?? '') : clean, LABEL_NAME_MAX).trim();
  return name ? { name, color: color ?? 'blue' } : null;
}

export type ImportContext = {
  /** Who can see the project: only they can be assigned. */
  people: readonly Pick<SyncRow<'user'>, 'id' | 'name' | 'email'>[];
  labels: readonly SyncRow<'label'>[];
  /** The estimate scale of the project's team. */
  scale: EstimateScale;
  /** `false` for a guest, who can't make labels (#715): only the ones that are there are put on. */
  makesLabels?: boolean;
};

export type PlannedIssue = {
  title: string;
  description: string;
  status: IssueStatus;
  priority: IssuePriority;
  assigneeId: string | null;
  /** Lower-cased names: of a label that is there, or of one of `newLabels`. */
  labels: string[];
  dueDate: string | null;
  estimate: number | null;
  /** Where in `issues` the parent is, always before this one. */
  parent: number | null;
};

export type ImportPlan = {
  issues: PlannedIssue[];
  newLabels: { name: string; color: LabelColor }[];
  /** Rows that make no issue, and values that an issue is made without. */
  left: {
    untitled: number;
    archived: number;
    assignees: number;
    dates: number;
    estimates: number;
    parents: number;
    labels: number;
    shortened: number;
  };
};

/**
 * A cell as it is meant. Only a Thrustq export has its `'` guards taken off: in any other file a leading quote is part
 * of the text.
 */
function cellsOf({ headers }: CsvFile): (value: string) => string {
  return headers.includes('ID') && headers.includes('Title') ? unguardCell : (value) => value;
}

/** The values of the status column, each once, as they are written. Empty when there are too many to choose for. */
export function statusValues(file: CsvFile, mapping: Mapping): string[] {
  if (mapping.status === null) return [];
  const column = mapping.status;
  const cell = cellsOf(file);
  const values = [...new Set(file.rows.map((row) => cell(row[column] ?? '').trim()).filter(Boolean))];
  return values.length > MAX_STATUS_VALUES ? [] : values;
}

/** The status of a cell: what the person chose for this value, else what its words say, else Backlog. */
export function statusOf(value: string, choices: Readonly<Record<string, IssueStatus>>): IssueStatus {
  const chosen = Object.hasOwn(choices, value) ? choices[value] : undefined;
  return chosen ?? guessStatus(value) ?? 'backlog';
}

function assigneeOf(value: string, people: ImportContext['people']): string | null {
  // The whole cell first (a name can hold a comma). Trello names every member of a card: the first one here gets it.
  for (const wanted of [value, ...value.split(',')].map((part) => fold(part.trim()))) {
    if (!wanted) continue;
    const byEmail = people.find((person) => fold(person.email) === wanted);
    if (byEmail) return byEmail.id;
    const byName = people.filter((person) => fold(person.name?.trim() ?? '') === wanted);
    if (byName.length === 1) return byName[0]?.id ?? null;
  }
  return null;
}

export function planImport(
  file: CsvFile,
  mapping: Mapping,
  choices: Readonly<Record<string, IssueStatus>>,
  context: ImportContext,
): ImportPlan {
  const completed = columnOf(file.headers, ['completed at', 'completed']);
  const archived = columnOf(file.headers, ['archived']);
  const left = {
    untitled: 0,
    archived: 0,
    assignees: 0,
    dates: 0,
    estimates: 0,
    parents: 0,
    labels: 0,
    shortened: 0,
  };
  const known = new Map(context.labels.map((label) => [label.name.toLowerCase(), label]));
  const newLabels = new Map<string, { name: string; color: LabelColor }>();
  const cell = cellsOf(file);

  const read = file.rows.flatMap((row) => {
    const at = (column: number | null) => (column === null ? '' : cell(row[column] ?? '').trim());
    if (/^(true|yes|1)$/i.test(at(archived))) {
      left.archived++;
      return [];
    }
    const whole = storable(at(mapping.title)).replace(/\s+/g, ' ').trim();
    if (!whole) {
      left.untitled++;
      return [];
    }
    const title = cut(whole, ISSUE_TITLE_MAX_LENGTH).trim();
    const text = storable(mapping.description === null ? '' : cell(row[mapping.description] ?? ''));
    const description = cut(text, MARKDOWN_MAX_LENGTH);
    if (title !== whole || description !== text) left.shortened++;

    const statusText = at(mapping.status);
    // A yes or a date (Asana): "Not yet", "N" or "0%" in somebody's own column is neither.
    const isComplete = /^(true|yes|1)$|^\d+[-/.]\d|\d{4}/i.test(at(completed));
    const status = isComplete ? 'done' : statusOf(statusText, choices);

    const assigneeText = at(mapping.assignee);
    const assigneeId = assigneeText ? assigneeOf(assigneeText, context.people) : null;
    if (assigneeText && !assigneeId) left.assignees++;

    const dueText = at(mapping.due_date);
    const dueDate = dueText ? readDate(dueText) : null;
    if (dueText && !dueDate) left.dates++;

    const estimateText = at(mapping.estimate).toLowerCase();
    const estimate =
      ESTIMATE_SCALE_VALUES[context.scale].find(
        (value) => estimateText === String(value) || estimateText === estimateLabel(context.scale, value).toLowerCase(),
      ) ?? null;
    if (estimateText && estimate === null) left.estimates++;

    const labels: string[] = [];
    for (const part of at(mapping.labels).split(',')) {
      const label = labelOfText(storable(part), known);
      if (!label) continue;
      const key = label.name.toLowerCase();
      if (labels.includes(key)) continue;
      const there = known.get(key);
      const most = context.makesLabels === false ? 0 : IMPORT_MAX_NEW_LABELS;
      const room = there ? !there.is_group : newLabels.has(key) || newLabels.size < most;
      if (!room || labels.length >= MAX_LABELS_PER_ISSUE) {
        left.labels++;
        continue;
      }
      if (!there && !newLabels.has(key)) newLabels.set(key, label);
      labels.push(key);
    }

    const issue: PlannedIssue = {
      title,
      description,
      status,
      priority: guessPriority(at(mapping.priority)) ?? 'none',
      assigneeId,
      labels,
      dueDate,
      estimate,
      parent: null,
    };
    return [{ issue, id: at(mapping.id), name: whole, parent: at(mapping.parent) }];
  });

  // A parent is named by its ID (Thrustq) or its title (Asana). One level of sub-issues: a parent has no parent here.
  const byId = new Map(read.flatMap((entry) => (entry.id ? [[entry.id, entry] as const] : [])));
  const byName = new Map<string, (typeof read)[number] | null>();
  for (const entry of read) byName.set(entry.name, byName.has(entry.name) ? null : entry);
  const parentOf = (entry: (typeof read)[number]) => {
    const parent = entry.parent ? (byId.get(entry.parent) ?? byName.get(entry.parent)) : undefined;
    return parent && parent !== entry ? parent : undefined;
  };
  const placed = new Map<(typeof read)[number], number>();
  const issues: PlannedIssue[] = [];
  const place = (entry: (typeof read)[number]): number => {
    const done = placed.get(entry);
    if (done !== undefined) return done;
    const parent = parentOf(entry);
    if (parent && !parentOf(parent)) entry.issue.parent = place(parent);
    else if (entry.parent) left.parents++;
    placed.set(entry, issues.length);
    return issues.push(entry.issue) - 1;
  };
  for (const entry of read) place(entry);

  return { issues, newLabels: [...newLabels.values()], left };
}

/** The plan as mutations: the new labels, then the issues in order, so a parent is there before its sub-issues. */
export function importRequests(
  plan: ImportPlan,
  projectId: string,
  labels: ImportContext['labels'],
  newId: () => string,
): MutationRequest[] {
  const created = plan.newLabels.map((label) => ({ id: newId(), ...label }));
  const ids = new Map<string, string>(
    [...labels, ...created].map((label) => [label.name.toLowerCase(), label.id] as const),
  );
  const issueIds = plan.issues.map(() => newId());
  return [
    ...created.map((args): MutationRequest => ({ name: 'label.create', args })),
    ...plan.issues.map((issue, index): MutationRequest => {
      // An issue has one label of a group.
      const labelIds = issue.labels.reduce<string[]>(
        (current, name) => withLabel(labels, current, ids.get(name) as string),
        [],
      );
      return {
        name: 'issue.create',
        args: {
          id: issueIds[index] as string,
          project_id: projectId,
          title: issue.title,
          ...(issue.description ? { description: issue.description } : {}),
          ...(issue.status === 'backlog' ? {} : { status: issue.status }),
          ...(issue.priority === 'none' ? {} : { priority: issue.priority }),
          ...(issue.assigneeId ? { assignee_id: issue.assigneeId } : {}),
          ...(labelIds.length ? { label_ids: labelIds } : {}),
          ...(issue.dueDate ? { due_date: issue.dueDate } : {}),
          ...(issue.estimate === null ? {} : { estimate: issue.estimate }),
          ...(issue.parent === null ? {} : { parent_id: issueIds[issue.parent] }),
        },
      };
    }),
  ];
}
