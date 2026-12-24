import {
  type PlannedIssue as CoreIssue,
  type ImportSource,
  labelColor,
  type Mapping,
} from '../../import-core/src/index.ts';
import type { LinearData } from './linear.ts';
import {
  buildPlan,
  commentBody,
  commentLine,
  commentPattern,
  importStatus,
  type PlannedIssue,
  parentsToRead,
  parseHeader,
} from './plan.ts';

// The Linear side of the shared importer core (`scripts/import-core`): what Linear gave, in the shape the core takes.

/** `linear-import-…` keys. Never change it after a real run: a retry would no longer find the earlier writes. */
export const KEY_PREFIX = 'linear-import';

const plural = (count: number, one: string): string => `${count} ${count === 1 ? one : `${one}s`}`;

export interface LinearCounts {
  readonly issues: number;
  readonly open: number;
  readonly completed: number;
  readonly canceled: number;
  readonly archived: number;
  readonly comments: number;
  readonly teams: number;
}

export function countLinear({ issues, teams }: LinearData): LinearCounts {
  const type = (name: string) => issues.filter((issue) => issue.state.type === name).length;
  return {
    issues: issues.length,
    open: issues.length - type('completed') - type('canceled') - type('duplicate'),
    completed: type('completed'),
    canceled: type('canceled') + type('duplicate'),
    archived: issues.filter((issue) => issue.archivedAt !== null).length,
    comments: issues.reduce((sum, issue) => sum + issue.comments.length, 0),
    teams: new Set(issues.map((issue) => issue.team.key)).size || teams.length,
  };
}

/**
 * What Thrustq has no place for, as lines for the end of the report: it is in the description header (or, for what is
 * not even there, only in Linear) and the person running the import should know how much of it there is.
 */
export function unmappedNotes(data: LinearData, droppedLinks: number): string[] {
  const { issues } = data;
  const lines: string[] = [];
  const add = (n: number, what: string, handling: string) => {
    if (n > 0) lines.push(`  ${what}: ${n}. ${handling}`);
  };
  const sum = (count: (issue: LinearData['issues'][number]) => number) =>
    issues.reduce((total, issue) => total + count(issue), 0);
  add(
    issues.filter((issue) => issue.assignee !== null).length,
    'Issues with an assignee',
    'Named in the header, nobody is assigned (the people of Linear are not users of Thrustq)',
  );
  add(
    issues.filter((issue) => issue.cycle !== null).length,
    'Issues in a cycle',
    'In the header, the cycles of Linear are not recreated',
  );
  add(
    sum((issue) => issue.relations.filter((entry) => entry.type === 'similar').length),
    'Similar-issue suggestions (each is on both issues)',
    'In the header as text, Thrustq has no such relation',
  );
  add(
    issues.filter((issue) => issue.dueDate !== null).length,
    'Issues with a due date',
    'In the header, Thrustq has no due dates',
  );
  add(
    issues.filter((issue) => importStatus(issue.state).guessed).length,
    'Issues in a Triage state (or one this script does not know)',
    'Imported as Backlog',
  );
  add(
    sum((issue) => issue.labels.filter((label) => label.group !== null).length),
    'Labels in a label group',
    'Imported by their own name, the group is dropped',
  );
  add(data.trashed, 'Issues in the trash', 'Left out, not imported');
  add(droppedLinks, 'Parent links that need a second level of sub-issues', 'The parent is in the header only');
  return lines;
}

const toCoreIssue = (planned: PlannedIssue): CoreIssue => ({
  ref: planned.identifier,
  title: planned.title,
  description: planned.description,
  status: planned.status,
  // A state this script had to guess a category for (triage) is not made a status of its own.
  ...(importStatus(planned.source.state).guessed ? {} : { statusName: planned.source.state.name }),
  ...(planned.source.estimate === null ? {} : { estimate: planned.source.estimate }),
  priority: planned.priority,
  labels: planned.labels.map((label) => ({ name: label.name, color: labelColor(label.color) })),
  parentRef: planned.parentIdentifier,
  relations: planned.relations,
  projectKey: planned.projectKey,
  ...(planned.placeBy ? { placeBy: planned.placeBy } : {}),
  ...(planned.follows ? { follows: planned.follows } : {}),
  comments: planned.comments.map((comment) => ({
    id: comment.id,
    label: comment.url || `${planned.identifier} comment ${comment.id}`,
    body: commentBody(comment),
    marker: commentLine(comment),
    markerPattern: commentPattern(comment),
    ...(comment.parentId === null ? {} : { parentId: comment.parentId }),
  })),
  sampleNote: planned.source.parentIdentifier === null ? '' : `, Linear parent ${planned.source.parentIdentifier}`,
});

export interface LinearSource {
  readonly source: ImportSource;
  readonly counts: LinearCounts;
  /** What could not be mapped, for the end of the report. Empty when everything was. */
  readonly notes: readonly string[];
}

export interface LinearSourceOptions {
  /** Import the issues of private teams too. Without it they are left out and counted. */
  readonly privateTeams?: boolean;
}

/** The line of the report about the private teams that were left out, or nothing. */
function leftOut(issues: LinearData['issues']): string {
  if (issues.length === 0) return '';
  const comments = issues.reduce((sum, issue) => sum + issue.comments.length, 0);
  const keys = [...new Set(issues.map((issue) => issue.team.key))].sort().join(', ');
  return `\nLeft out: ${plural(issues.length, 'issue')} (with ${plural(comments, 'comment')}) of private teams (${keys}). --include-private-teams imports them: everyone who sees the Thrustq project they go to reads them`;
}

/**
 * The issues of private teams that are left out, the rest, and those that are not imported and still place their
 * sub-issues: the left out ones, the trashed ones and those that were not asked for.
 */
function scopeOf(all: LinearData, options: LinearSourceOptions) {
  const hidden = options.privateTeams ? [] : all.issues.filter((issue) => issue.team.private);
  const issues = all.issues.filter((issue) => !hidden.includes(issue));
  return { hidden, issues, notImported: [...(all.trashedPlaces ?? []), ...(all.outsidePlaces ?? []), ...hidden] };
}

/** The parents to look up in Linear, as their place decides where an issue of this import goes (`withOutsidePlaces`). */
export function outsideParents(all: LinearData, mapping: Mapping, options: LinearSourceOptions = {}): string[] {
  const { issues, notImported } = scopeOf(all, options);
  const unreadable = new Set(all.unreadable.map((entry) => entry.ref));
  return parentsToRead(issues, mapping, notImported).filter((ref) => !unreadable.has(ref));
}

/** The Linear issues of `data` as an `ImportSource`. The scope of the keys is the workspace (its url key). */
export function linearSource(all: LinearData, mapping: Mapping, options: LinearSourceOptions = {}): LinearSource {
  const { hidden, issues, notImported } = scopeOf(all, options);
  const data: LinearData = { ...all, issues };
  const plan = buildPlan(data.issues, mapping, data.unreadable, notImported);
  const counts = countLinear(data);
  const { urlKey } = data.organization;
  const source: ImportSource = {
    name: 'Linear',
    keyPrefix: KEY_PREFIX,
    scope: urlKey,
    summary: `Linear: ${plural(counts.issues, 'issue')} in ${plural(counts.teams, 'team')} (${counts.open} open, ${counts.completed} completed, ${counts.canceled} canceled; ${counts.archived} archived), ${plural(counts.comments, 'comment')}${leftOut(hidden)}`,
    issues: plan.issues.map(toCoreIssue),
    droppedLinks: plan.droppedLinks,
    unreadableRefs: new Set(data.unreadable.map((entry) => entry.ref)),
    labelOf: (ref) => ref,
    refOfHeader: (description) => parseHeader(description, urlKey),
  };
  return { source, counts, notes: unmappedNotes(data, plan.droppedLinks.length) };
}
