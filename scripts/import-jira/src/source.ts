import {
  type PlannedIssue as CoreIssue,
  commentLinePattern,
  escapeRegExp,
  type ImportSource,
  type Mapping,
} from '../../import-core/src/index.ts';
import type { JiraData } from './jira.ts';
import {
  buildPlan,
  commentLine,
  epicFact,
  importPriority,
  importStatus,
  type PlannedIssue,
  parseHeader,
  relationSide,
} from './plan.ts';

// The Jira side of the shared importer core (`scripts/import-core`): what Jira gave, in the shape the core takes.

/** `jira-import-…` keys. Never change it after a real run: a retry would no longer find the earlier writes. */
export const KEY_PREFIX = 'jira-import';

const plural = (count: number, one: string): string => `${count} ${count === 1 ? one : `${one}s`}`;

export interface JiraCounts {
  readonly issues: number;
  readonly open: number;
  readonly done: number;
  readonly canceled: number;
  readonly comments: number;
  readonly projects: number;
}

export function countJira({ issues, projects }: JiraData): JiraCounts {
  const status = (issue: JiraData['issues'][number]) => importStatus(issue.status, issue.resolution).status;
  const canceled = issues.filter((issue) => status(issue) === 'canceled').length;
  const done = issues.filter((issue) => status(issue) === 'done').length;
  return {
    issues: issues.length,
    open: issues.length - canceled - done,
    done,
    canceled,
    comments: issues.reduce((sum, issue) => sum + issue.comments.length, 0),
    projects: new Set(issues.map((issue) => issue.project.key)).size || projects.length,
  };
}

/** `Cannot Reproduce 2, Fixed 1`: names with how many times, most first. */
const tally = (names: readonly string[]): string => {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts]
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .map(([name, count]) => `${name} ${count}`)
    .join(', ');
};

/**
 * What Thrustq has no place for, as lines for the end of the report: it is in the description header (or, for what is
 * not even there, only in Jira) and the person running the import should know how much of it there is.
 */
export function unmappedNotes(data: JiraData, plan: readonly PlannedIssue[], droppedLinks: number): string[] {
  const { issues } = data;
  const lines: string[] = [];
  const add = (n: number, what: string, handling: string) => {
    if (n > 0) lines.push(`  ${what}: ${n}. ${handling}`);
  };
  add(
    issues.filter((issue) => issue.assignee !== null).length,
    'Issues with an assignee',
    'Named in the header, nobody is assigned (the people of Jira are not users of Thrustq)',
  );
  add(
    issues.filter((issue) => issue.sprints.length > 0).length,
    'Issues in a sprint',
    'In the header, the sprints of Jira are not recreated',
  );
  add(
    issues.filter((issue) => issue.dueDate !== null).length,
    'Issues with a due date',
    'In the header, Thrustq has no due dates',
  );
  add(
    issues.filter((issue) => epicFact(issue) !== null).length,
    'Issues under an epic (or another parent above a story)',
    'The epic is in the header, Thrustq nests only sub-tasks',
  );
  const otherLinks = issues.flatMap((issue) => issue.links.filter((link) => relationSide(link.phrase) === undefined));
  add(
    otherLinks.length,
    `Issue links of another kind (${tally(otherLinks.map((link) => link.phrase))})`,
    'In the header as text only; only blocks, duplicates and relates to become Thrustq relations',
  );
  add(
    issues.filter((issue) => importStatus(issue.status, issue.resolution).guessed).length,
    'Issues in a status with no category (or one this script does not know)',
    'Imported as Backlog',
  );
  const resolutions = issues
    .filter(
      (issue) =>
        issue.resolution !== null &&
        !/^done$/i.test(issue.resolution) &&
        importStatus(issue.status, issue.resolution).status === 'done',
    )
    .map((issue) => issue.resolution ?? '');
  add(
    resolutions.length,
    `Resolved issues whose resolution is not Done (${tally(resolutions)})`,
    'Imported as Done; only "Won\'t Do" and "Duplicate" are Canceled; the resolution is in the header',
  );
  const priorities = issues
    .filter((issue) => issue.priority !== null && importPriority(issue.priority) === undefined)
    .map((issue) => issue.priority ?? '');
  add(
    priorities.length,
    `Issues with a priority this script does not map (${tally(priorities)})`,
    'Imported with no priority; the Jira priority is in the header',
  );
  add(
    issues.reduce((sum, issue) => sum + issue.attachments, 0),
    'Attachments',
    'Not imported: the files stay in Jira, and a description that showed one says "Attachment not imported"',
  );
  add(droppedLinks, 'Parent links that need a second level of sub-issues', 'The parent is in the header only');
  // What the conversion of descriptions and comments could not keep, once each with how many texts had it.
  const losses = new Map<string, number>();
  for (const issue of plan) for (const loss of issue.losses) losses.set(loss, (losses.get(loss) ?? 0) + 1);
  for (const [loss, count] of losses)
    lines.push(`  Descriptions and comments with a loss (${loss}): ${count}. The text is kept, see the guide`);
  return lines;
}

/**
 * The name of the issue's status, when the status alone decides the category: not when this script guessed one, or when
 * the resolution made a Done status Canceled.
 */
function statusNameOf(planned: PlannedIssue): string | undefined {
  const { status, guessed } = importStatus(planned.source.status, null);
  return !guessed && status === planned.status ? planned.source.status.name : undefined;
}

const toCoreIssue = (planned: PlannedIssue): CoreIssue => ({
  ref: planned.key,
  title: planned.title,
  description: planned.description,
  status: planned.status,
  ...(statusNameOf(planned) === undefined ? {} : { statusName: statusNameOf(planned) as string }),
  ...(planned.source.storyPoints === null ? {} : { estimate: planned.source.storyPoints }),
  ...(planned.priority === undefined ? {} : { priority: planned.priority }),
  // Jira labels have no colour: every one is the colour of a label with none (blue), as a grey label of another source is.
  labels: planned.labels.map((name) => ({ name, color: 'blue' as const })),
  parentRef: planned.parentKey,
  relations: planned.relations,
  projectKey: planned.projectKey,
  comments: planned.comments.map(({ comment, body }) => ({
    id: comment.id,
    label: comment.url,
    body,
    marker: commentLine(comment),
    // The link does not change; the author's name can.
    markerPattern: commentLinePattern('Jira', escapeRegExp(comment.url)),
  })),
  sampleNote:
    planned.source.parent !== null && planned.parentKey !== null ? `, Jira parent ${planned.source.parent.key}` : '',
});

export interface JiraSource {
  readonly source: ImportSource;
  readonly counts: JiraCounts;
  /** What could not be mapped, for the end of the report. Empty when everything was. */
  readonly notes: readonly string[];
}

export interface JiraSourceOptions {
  /** Import the comments with restricted visibility too. Without it they are left out and counted. */
  readonly restrictedComments?: boolean;
}

/** The line of the report about the comments that were left out, or nothing. */
const leftOut = (count: number): string =>
  count === 0
    ? ''
    : `\nLeft out: ${plural(count, 'comment')} with restricted visibility (a role, a group or an internal note). --include-restricted-comments imports them: everyone who sees the Thrustq project reads them`;

/** The Jira issues of `data` as an `ImportSource`. The scope of the keys is the site (its host). */
export function jiraSource(all: JiraData, mapping: Mapping, options: JiraSourceOptions = {}): JiraSource {
  const issues = all.issues.map((issue) =>
    options.restrictedComments
      ? issue
      : { ...issue, comments: issue.comments.filter((comment) => !comment.restricted) },
  );
  const data: JiraData = { ...all, issues };
  const hidden =
    all.issues.reduce((sum, issue) => sum + issue.comments.length, 0) -
    issues.reduce((sum, issue) => sum + issue.comments.length, 0);
  const plan = buildPlan(data.issues, mapping, data.unreadable);
  const counts = countJira(data);
  const { baseUrl, host } = data.site;
  const source: ImportSource = {
    name: 'Jira',
    keyPrefix: KEY_PREFIX,
    scope: host,
    summary: `Jira: ${plural(counts.issues, 'issue')} in ${plural(counts.projects, 'project')} (${counts.open} open, ${counts.done} done, ${counts.canceled} canceled), ${plural(counts.comments, 'comment')}${leftOut(hidden)}`,
    issues: plan.issues.map(toCoreIssue),
    droppedLinks: plan.droppedLinks,
    unreadableRefs: new Set(data.unreadable.map((entry) => entry.ref)),
    labelOf: (ref) => ref,
    refOfHeader: (description) => parseHeader(description, baseUrl),
  };
  return { source, counts, notes: unmappedNotes(data, plan.issues, plan.droppedLinks.length) };
}
