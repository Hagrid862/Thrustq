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
  type IssueRelationKey,
  type IssueRelationSide,
  type IssueStatus,
  issueRelationKeyFromSide,
  type LabelColor,
  MARKDOWN_MAX_LENGTH,
  type SyncRow,
} from '@thrustq/shared';
import { withLabel } from '../issue/label-groups';
import type { MutationRequest } from '../sync/engine';
import { readComments } from './comments';
import { parseCsv, unguardCell } from './csv';

export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 500;
export const IMPORT_MAX_COLUMNS = 100;
export const IMPORT_MAX_NEW_LABELS = 50;
export const IMPORT_MAX_COMMENTS = 2000;
export const IMPORT_MAX_RELATIONS = 1000;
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
  ['canceled', 'canceled|cancelled|wont do|wont fix'],
  ['duplicate', 'duplicate'],
  ['triage', 'triage'],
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
/** A title as one line, as a row's is read and as an issue's is compared with it. */
const oneLine = (value: string) => storable(value).replace(/\s+/g, ' ').trim();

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
  /** The statuses of the project's team (#714). */
  statuses: readonly Pick<SyncRow<'team_status'>, 'id' | 'name' | 'category'>[];
  /** The project's issues, to tell a file that was imported before. */
  existing: readonly Pick<SyncRow<'issue'>, 'id' | 'title' | 'description' | 'created_at' | 'parent_id'>[];
  /** `false` for a guest, who can't make labels (#715): only the ones that are there are put on. */
  makesLabels?: boolean;
};

export type PlannedIssue = {
  title: string;
  description: string;
  status: IssueStatus;
  /** A status of the project's team, whose category `status` is. */
  statusId: string | null;
  priority: IssuePriority;
  assigneeId: string | null;
  /** Lower-cased names: of a label that is there, or of one of `newLabels`. */
  labels: string[];
  dueDate: string | null;
  estimate: number | null;
  /** ISO time the file says the issue was made. */
  createdAt: string | null;
  comments: PlannedComment[];
  /** Where in `issues` the parent is, always before this one, or the id of an issue that is there already. */
  parent: number | string | null;
};

export type PlannedComment = {
  body: string;
  /** Where in the issue's comments the first comment of its thread is, for a reply. */
  parent: number | null;
};

/** An end of a relation: a place in `issues`, or the id of an issue that is there already. */
type PlannedEnd = number | string;
export type PlannedRelation = Omit<IssueRelationKey, 'issue_id' | 'related_issue_id'> & {
  from: PlannedEnd;
  to: PlannedEnd;
};

export type ImportPlan = {
  issues: PlannedIssue[];
  newLabels: { name: string; color: LabelColor }[];
  relations: PlannedRelation[];
  /** Rows that are issues of the project already: skipped, unless asked for. */
  duplicates: number;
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
    teamStatuses: number;
    created: number;
    comments: number;
    relations: number;
    /** Relations over `IMPORT_MAX_RELATIONS`. */
    relationsOver: number;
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

/** The time a cell says an issue was made: the instant where it has one, else the middle of its day. */
function readCreated(value: string): string | null {
  if (/^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:?\d\d)$/.test(value)) {
    const at = new Date(value);
    return Number.isNaN(at.getTime()) ? null : at.toISOString();
  }
  const date = readDate(value);
  return date && `${date}T12:00:00.000Z`;
}

/** A comment as the importer writes it: who said it and when first, unless an earlier import put that there. */
function commentBody({ author, at, body }: ReturnType<typeof readComments>[number]): string {
  const said = /^\*\*[^\n]{1,200}\*\* commented on \d{4}-\d\d-\d\d:/.test(body);
  const heading = author && at && !said ? `**${author.replaceAll('*', '')}** commented on ${at.slice(0, 10)}:\n\n` : '';
  return cut(`${heading}${storable(body)}`, MARKDOWN_MAX_LENGTH).trim();
}

const RELATION_COLUMNS: readonly (readonly [IssueRelationSide, string])[] = [
  ['blocks', 'blocks'],
  ['blocked_by', 'blocked by'],
  ['related', 'related to'],
  ['duplicate_of', 'duplicate of'],
];

const sameText = (a: string, b: string) => a.replace(/\r\n?/g, '\n').trim() === b.replace(/\r\n?/g, '\n').trim();

/**
 * Which issue of the project each row already is, if any: the same title, and the same creation time or, where that
 * can't tell, the same description. An issue stands for one row only.
 */
function findExisting(
  existing: ImportContext['existing'],
): (row: Pick<PlannedIssue, 'title' | 'description' | 'createdAt'>) => ImportContext['existing'][number] | undefined {
  const byTitle = new Map<string, ImportContext['existing'][number][]>();
  for (const issue of existing) {
    const title = cut(oneLine(issue.title), ISSUE_TITLE_MAX_LENGTH).trim();
    const found = byTitle.get(title);
    if (found) found.push(issue);
    else byTitle.set(title, [issue]);
  }
  return ({ title, description, createdAt }) => {
    const candidates = byTitle.get(title) ?? [];
    const made = createdAt === null ? null : Date.parse(createdAt);
    let at = made === null ? -1 : candidates.findIndex((issue) => Date.parse(issue.created_at) === made);
    // With a time in the file, two issues without a description are not one for having the same title.
    if (at < 0 && (made === null || description.trim() !== '')) {
      at = candidates.findIndex((issue) => sameText(issue.description, description));
    }
    return at < 0 ? undefined : candidates.splice(at, 1)[0];
  };
}

export function planImport(
  file: CsvFile,
  mapping: Mapping,
  choices: Readonly<Record<string, IssueStatus>>,
  context: ImportContext,
  { includeDuplicates = false }: { includeDuplicates?: boolean } = {},
): ImportPlan {
  const completed = columnOf(file.headers, ['completed at', 'completed']);
  const archived = columnOf(file.headers, ['archived']);
  // Read without being offered, like the two above: the columns Thrustq's export writes, and their usual names.
  const teamStatusColumn = columnOf(file.headers, ['team status']);
  const createdColumn = columnOf(file.headers, ['created', 'created at', 'date created', 'created date']);
  const commentsColumn = columnOf(file.headers, ['comments']);
  const relationColumns = RELATION_COLUMNS.map(([side, name]) => [side, columnOf(file.headers, [name])] as const);
  const statusByName = new Map(context.statuses.map((status) => [fold(status.name.trim()), status]));
  const existingOf = findExisting(context.existing);
  const left = {
    untitled: 0,
    archived: 0,
    assignees: 0,
    dates: 0,
    estimates: 0,
    parents: 0,
    labels: 0,
    shortened: 0,
    teamStatuses: 0,
    created: 0,
    comments: 0,
    relations: 0,
    relationsOver: 0,
  };
  let duplicates = 0;
  let commentCount = 0;
  const known = new Map(context.labels.map((label) => [label.name.toLowerCase(), label]));
  const newLabels = new Map<string, { name: string; color: LabelColor }>();
  const cell = cellsOf(file);

  const read = file.rows.flatMap((row) => {
    const at = (column: number | null) => (column === null ? '' : cell(row[column] ?? '').trim());
    if (/^(true|yes|1)$/i.test(at(archived))) {
      left.archived++;
      return [];
    }
    const whole = oneLine(at(mapping.title));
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
    const teamStatusText = at(teamStatusColumn);
    const teamStatus = isComplete ? undefined : statusByName.get(fold(teamStatusText));
    const status = teamStatus?.category ?? (isComplete ? 'done' : statusOf(statusText, choices));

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

    const createdText = at(createdColumn);
    const createdAt = createdText ? readCreated(createdText) : null;
    if (createdText && !createdAt) left.created++;

    const match = existingOf({ title, description, createdAt });
    if (match) duplicates++;
    const skipped = match !== undefined && !includeDuplicates;
    const entry = {
      id: at(mapping.id),
      name: whole,
      parent: at(mapping.parent),
      relations: relationColumns.flatMap(([side, column]) =>
        at(column)
          .split(',')
          .map((key) => key.trim())
          .filter(Boolean)
          .map((key) => [side, key] as const),
      ),
    };
    // A skipped row is still there to be a parent or the other end of a relation.
    if (skipped) return [{ ...entry, issue: null, existing: match }];

    if (teamStatusText && !teamStatus && !isComplete && words(teamStatusText) !== words(status.replace('_', ' '))) {
      left.teamStatuses++;
    }

    const comments: PlannedComment[] = [];
    let thread: number | null = null;
    for (const read of readComments(commentsColumn === null ? '' : cell(row[commentsColumn] ?? ''))) {
      const body = commentBody(read);
      if (!body) continue;
      if (commentCount >= IMPORT_MAX_COMMENTS) {
        left.comments++;
        continue;
      }
      commentCount++;
      const parent: number | null = read.reply ? thread : null;
      if (parent === null) thread = comments.length;
      comments.push({ body, parent });
    }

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
      statusId: teamStatus?.id ?? null,
      priority: guessPriority(at(mapping.priority)) ?? 'none',
      assigneeId,
      labels,
      dueDate,
      estimate,
      createdAt,
      comments,
      parent: null,
    };
    return [
      {
        ...entry,
        issue: issue as PlannedIssue | null,
        existing: undefined as ImportContext['existing'][number] | undefined,
      },
    ];
  });

  // A parent is named by its ID (Thrustq) or its title (Asana). One level of sub-issues: a parent has no parent here.
  const byId = new Map(read.flatMap((entry) => (entry.id ? [[entry.id, entry] as const] : [])));
  const byName = new Map<string, (typeof read)[number] | null>();
  for (const entry of read) byName.set(entry.name, byName.has(entry.name) ? null : entry);
  const parentOf = (entry: (typeof read)[number]) => {
    const parent = entry.parent ? (byId.get(entry.parent) ?? byName.get(entry.parent)) : undefined;
    return parent && parent !== entry ? parent : undefined;
  };
  const placed = new Map<(typeof read)[number], PlannedEnd>();
  const issues: PlannedIssue[] = [];
  const place = (entry: (typeof read)[number]): PlannedEnd => {
    const done = placed.get(entry);
    if (done !== undefined) return done;
    if (!entry.issue) {
      const id = entry.existing?.id as string;
      placed.set(entry, id);
      return id;
    }
    const parent = parentOf(entry);
    // One level: neither the file's parent nor the issue that is there already may have a parent of its own.
    if (parent && !parentOf(parent) && !parent.existing?.parent_id) entry.issue.parent = place(parent);
    else if (entry.parent) left.parents++;
    placed.set(entry, issues.length);
    return issues.push(entry.issue) - 1;
  };
  for (const entry of read) place(entry);

  const relations = new Map<string, PlannedRelation>();
  for (const entry of read) {
    for (const [side, key] of entry.relations) {
      const other = byId.get(key);
      if (!other) {
        if (entry.issue) left.relations++;
        continue;
      }
      // Between two issues that are there already nothing is changed: a relation may have been removed on purpose.
      if (other === entry || (!entry.issue && !other.issue)) continue;
      const ends = [place(entry), place(other)] as const;
      // Stand-ins in id order, so only "blocked by" turns the pair around.
      const { issue_id, type } = issueRelationKeyFromSide(side, '0', '1');
      const [from, to] = issue_id === '0' ? ends : [ends[1], ends[0]];
      const pair = type === 'related' ? [String(from), String(to)].sort() : [String(from), String(to)];
      const identity = `${type} ${pair.join(' ')}`;
      if (relations.has(identity)) continue;
      if (relations.size >= IMPORT_MAX_RELATIONS) left.relationsOver++;
      else relations.set(identity, { from, to, type });
    }
  }

  return { issues, newLabels: [...newLabels.values()], relations: [...relations.values()], duplicates, left };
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
  const idOf = (end: PlannedEnd) => (typeof end === 'string' ? end : (issueIds[end] as string));
  const comments = plan.issues.flatMap((issue, index): MutationRequest[] => {
    const ids = issue.comments.map(() => newId());
    return issue.comments.map((comment, at) => ({
      name: 'comment.create',
      args: {
        id: ids[at] as string,
        issue_id: issueIds[index] as string,
        body: comment.body,
        references: false,
        ...(comment.parent === null ? {} : { parent_id: ids[comment.parent] }),
      },
    }));
  });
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
          // The IDs in an imported text are those of the file, not necessarily of this workspace.
          ...(issue.description ? { description: issue.description, references: false } : {}),
          // Always named: without a status, an outsider's import would wait in the team's triage queue (#708).
          status: issue.status,
          ...(issue.statusId ? { status_id: issue.statusId } : {}),
          ...(issue.priority === 'none' ? {} : { priority: issue.priority }),
          ...(issue.assigneeId ? { assignee_id: issue.assigneeId } : {}),
          ...(labelIds.length ? { label_ids: labelIds } : {}),
          ...(issue.dueDate ? { due_date: issue.dueDate } : {}),
          ...(issue.estimate === null ? {} : { estimate: issue.estimate }),
          ...(issue.parent === null ? {} : { parent_id: idOf(issue.parent) }),
          ...(issue.createdAt ? { created_at: issue.createdAt } : {}),
        },
      };
    }),
    ...comments,
    ...plan.relations.map(
      (relation): MutationRequest => ({
        name: 'issue_relation.add',
        args: { issue_id: idOf(relation.from), related_issue_id: idOf(relation.to), type: relation.type },
      }),
    ),
  ];
}
