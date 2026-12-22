import {
  adfToMarkdown,
  clip,
  headerLine as coreHeaderLine,
  type IssuePriority,
  type IssueStatus,
  isoDay,
  type Mapping,
  type PlannedRelation,
  parseHeader as parseCoreHeader,
  planStructure,
  type RelationSide,
  TEXT_MAX,
  TITLE_MAX,
  type Unreadable,
  unreadableLinks,
} from '../../import-core/src/index.ts';
import type { JiraComment, JiraIssue } from './jira.ts';

// The pure part of the import: how a Jira issue becomes a Thrustq issue. Nothing here reads or writes anything, so every
// rule has a test and the dry run prints exactly what the real run would do. What every importer shares (the limits,
// `clip`, the mapping file, the structure rule, ADF to Markdown) is in `scripts/import-core`.

/** A resolution that means the work was not done (the issue names two): the issue is Canceled, not Done. */
const CANCELED_RESOLUTIONS = new Set(["won't do", 'duplicate']);

/** Jira writes `Won't Do` with a straight or a curly apostrophe, depending on who typed the resolution. */
const normalise = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[‘’`´]/g, "'")
    .trim();

export const isCanceledResolution = (resolution: string | null): boolean =>
  resolution !== null && CANCELED_RESOLUTIONS.has(normalise(resolution));

/**
 * A status of Jira belongs to a status category, and the category decides: To Do is Todo, In Progress is In Progress,
 * Done is Done. An issue that is Done with the resolution "Won't Do" or "Duplicate" is Canceled. A status with no
 * category (Jira calls it "No Category") or one this script does not know is Backlog, and counted.
 */
export function importStatus(
  status: { readonly name: string; readonly category: string },
  resolution: string | null,
): { readonly status: IssueStatus; readonly guessed: boolean } {
  switch (status.category) {
    case 'new':
      return { status: 'todo', guessed: false };
    case 'indeterminate':
      return { status: 'in_progress', guessed: false };
    case 'done':
      return { status: isCanceledResolution(resolution) ? 'canceled' : 'done', guessed: false };
    default:
      return { status: 'backlog', guessed: true };
  }
}

/** Highest is Urgent, High is High, Medium is Medium, Low and Lowest are Low. Any other name (or none): no priority sent. */
export function importPriority(name: string | null): IssuePriority | undefined {
  switch (name === null ? '' : normalise(name)) {
    case 'highest':
      return 'urgent';
    case 'high':
      return 'high';
    case 'medium':
      return 'medium';
    case 'low':
    case 'lowest':
      return 'low';
    default:
      return undefined;
  }
}

/** The line the importer finds its own issues by: `Imported from Jira PLAT-123 · <url>`. */
export const headerLine = (issue: Pick<JiraIssue, 'key' | 'url'>): string =>
  coreHeaderLine('Jira', issue.key, issue.url);

/**
 * The key in the first line of a description, when that line is the header of an issue of this site; else null. The
 * address is the one Jira's own `browse` page has, so it is compared whole.
 */
export function parseHeader(description: string, baseUrl: string): string | null {
  const found = parseCoreHeader('Jira', description);
  if (!found || !/^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(found.id)) return null;
  return found.url === `${baseUrl}/browse/${found.id}` ? found.id : null;
}

export const commentLine = (comment: Pick<JiraComment, 'author' | 'createdAt' | 'url'>): string =>
  `**${comment.author}** commented on ${isoDay(comment.createdAt)} · [Jira](${comment.url})`;

/** The text of a description or comment, and what the conversion lost. */
export interface Converted {
  readonly markdown: string;
  readonly losses: readonly string[];
}

export const convert = (adf: unknown): Converted => adfToMarkdown(adf);

/** A comment of Thrustq made from a Jira one: the author is named in the text, the link says where it came from. */
export function commentBody(comment: JiraComment, converted: Converted): string {
  const text = converted.markdown.trim() === '' ? '_(no text)_' : converted.markdown;
  return clip(`${commentLine(comment)}\n\n${text}`, TEXT_MAX);
}

/** The sub-issue link Thrustq keeps: only a sub-task has a parent in this sense. The epic of a story is not one. */
export const parentKeyOf = (issue: JiraIssue): string | null =>
  issue.issueType.subtask && issue.parent !== null ? issue.parent.key : null;

/** The parent above a story or task (its epic), which is not a sub-issue and is named in the header: `Epic: PLAT-1`. */
export function epicFact(issue: JiraIssue): string | null {
  if (issue.issueType.subtask) return null;
  if (issue.parent !== null) return `${issue.parent.type === '' ? 'Parent' : issue.parent.type}: ${issue.parent.key}`;
  return issue.epicLink === null ? null : `Epic: ${issue.epicLink}`;
}

/**
 * The link types of Jira that Thrustq has, by the phrase Jira shows on the issue's side (those of its built-in Blocks,
 * Duplicate and Relates types). Any other phrase ("clones", "causes", a renamed one) stays text in the header.
 */
const RELATION_PHRASES: ReadonlyMap<string, RelationSide> = new Map([
  ['blocks', 'blocks'],
  ['is blocked by', 'blocked_by'],
  ['duplicates', 'duplicate_of'],
  ['is duplicated by', 'duplicated_by'],
  ['relates to', 'related'],
]);

export const relationSide = (phrase: string): RelationSide | undefined => RELATION_PHRASES.get(normalise(phrase));

export const relationsOf = (issue: Pick<JiraIssue, 'links'>): PlannedRelation[] =>
  issue.links.flatMap((link) => {
    const type = relationSide(link.phrase);
    return type === undefined ? [] : [{ type, ref: link.key }];
  });

const capitalise = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);

/** `Blocks: PLAT-4, PLAT-5`, `Is blocked by: PLAT-2`: one line per phrase of Jira, in the order Jira lists them. */
const linkFacts = (links: JiraIssue['links']): string[] => {
  const byPhrase = new Map<string, string[]>();
  for (const link of links) {
    const keys = byPhrase.get(link.phrase) ?? [];
    if (!keys.includes(link.key)) keys.push(link.key);
    byPhrase.set(link.phrase, keys);
  }
  return [...byPhrase].map(([phrase, keys]) => `${capitalise(phrase)}: ${keys.join(', ')}`);
};

/** `Sprint 3 (closed), Sprint 4 (active)`. */
const sprintFact = (sprints: JiraIssue['sprints']): string =>
  `${sprints.length === 1 ? 'Sprint' : 'Sprints'}: ${sprints.map((sprint) => (sprint.state === '' ? sprint.name : `${sprint.name} (${sprint.state})`)).join(', ')}`;

/**
 * The description: the header and the facts Thrustq has no field for, then the Jira description converted to Markdown.
 * Thrustq has no assignee that is not a person of the workspace and no story points, sprint or due date to import into,
 * so those are here. The links are named too: the run makes the ones Thrustq has as relations (`relationsOf`), but only
 * between issues that are both in Thrustq.
 */
export function describe(issue: JiraIssue, ancestors: readonly string[], body: string): string {
  const facts = [`Opened ${isoDay(issue.createdAt)}${issue.reporter ? ` by ${issue.reporter}` : ''}`];
  if (issue.resolvedAt) facts.push(`Resolved ${isoDay(issue.resolvedAt)}`);
  facts.push(`Jira status: ${issue.status.name}`);
  if (issue.resolution !== null && normalise(issue.resolution) !== 'done')
    facts.push(`Jira resolution: ${issue.resolution}`);
  facts.push(`Jira type: ${issue.issueType.name}`);
  facts.push(`Jira project: ${issue.project.name} (${issue.project.key})`);
  if (importPriority(issue.priority) === undefined && issue.priority !== null)
    facts.push(`Jira priority: ${issue.priority}`);
  if (ancestors.length > 0) facts.push(`Jira parents: ${ancestors.join(' › ')}`);
  const epic = epicFact(issue);
  if (epic !== null) facts.push(epic);
  if (issue.assignee) facts.push(`Assignee: ${issue.assignee}`);
  if (issue.storyPoints !== null) facts.push(`Story points: ${issue.storyPoints}`);
  if (issue.sprints.length > 0) facts.push(sprintFact(issue.sprints));
  if (issue.dueDate) facts.push(`Due ${isoDay(issue.dueDate)}`);
  facts.push(...linkFacts(issue.links));
  const header = [headerLine(issue), '', ...facts.map((fact) => `- ${fact}`)];
  const text = body.trim() === '' ? '' : `\n\n---\n\n${body}`;
  return clip(`${header.join('\n')}${text}`, TEXT_MAX);
}

export interface PlannedIssue {
  readonly key: string;
  readonly title: string;
  readonly description: string;
  readonly status: IssueStatus;
  /** Left out (not sent) when Jira has no priority or one this script does not map. */
  readonly priority: IssuePriority | undefined;
  readonly labels: readonly string[];
  /** Made as Thrustq relations once both issues exist. */
  readonly relations: readonly PlannedRelation[];
  /** The sub-issue link Thrustq keeps: the key of the parent, or null for a top-level issue. */
  readonly parentKey: string | null;
  /** The key of `mapping.projects` that picks the issue's project, or null: Triage, or the parent's project. */
  readonly projectKey: string | null;
  /** Oldest first, each with its text converted. */
  readonly comments: readonly { readonly comment: JiraComment; readonly body: string }[];
  /** What the conversion of the description and the comments could not keep, one entry per text that lost it. */
  readonly losses: readonly string[];
  readonly source: JiraIssue;
}

export interface Plan {
  /** In the order they are made: a parent, then its sub-issues, so a limit never cuts a sub-issue from its parent. */
  readonly issues: readonly PlannedIssue[];
  /** Parent links Jira has and Thrustq cannot keep (an issue has one level of sub-issues), by key. */
  readonly droppedLinks: readonly string[];
}

/**
 * Where a top-level issue goes: the Thrustq project the mapping gives its Jira project, by key and then by name (any
 * case), else null for the Triage project of `triageTeam`. Returns the key as the mapping has it.
 */
export function projectKeyOf(issue: Pick<JiraIssue, 'project'>, mapping: Mapping): string | null {
  const keys = new Map(Object.keys(mapping.projects).map((key) => [key.toLowerCase(), key]));
  for (const candidate of [issue.project.key, issue.project.name]) {
    const found = keys.get(candidate.toLowerCase());
    if (found !== undefined) return found;
  }
  return null;
}

/**
 * The structure rule (`planStructure` in the core). A Jira sub-task is a sub-issue; the epic of a story is not (it is
 * named in the header), so the epics, stories and tasks are top-level and only the sub-tasks nest. Jira has one level of
 * sub-tasks, so nothing is dropped unless a site's own hierarchy gives a sub-task children. A parent that is not among
 * the issues (another project, or a query that did not return it) is named in the header too.
 */
export function buildPlan(
  issues: readonly JiraIssue[],
  mapping: Mapping,
  unreadable: readonly Unreadable[] = [],
): Plan {
  const left = unreadableLinks(unreadable);
  const known = new Set([...issues.map((issue) => issue.key), ...left.map((link) => link.ref)]);
  const structure = planStructure([
    ...issues.map((issue) => ({ ref: issue.key, parentRef: parentKeyOf(issue) })),
    ...left,
  ]);
  const planned = new Map<string, PlannedIssue>();
  for (const issue of issues) {
    const ref = issue.key;
    const parent = structure.parentOf.get(ref) ?? null;
    const ancestors = structure.ancestorsOf(ref);
    const parentKey = parentKeyOf(issue);
    if (parentKey !== null && !known.has(parentKey)) ancestors.push(parentKey);
    const description = convert(issue.description);
    const comments = issue.comments.map((comment) => ({ comment, converted: convert(comment.body) }));
    planned.set(ref, {
      key: ref,
      title: clip(issue.summary.trim() === '' ? `Jira issue ${ref}` : issue.summary.trim(), TITLE_MAX),
      description: describe(issue, ancestors, description.markdown),
      status: importStatus(issue.status, issue.resolution).status,
      priority: importPriority(issue.priority),
      labels: [...new Set(issue.labels)],
      relations: relationsOf(issue),
      parentKey: parent,
      // Jira keeps a sub-task in its parent's project, so it follows the parent also when that was moved in Thrustq.
      projectKey: parent !== null ? null : projectKeyOf(issue, mapping),
      comments: comments.map(({ comment, converted }) => ({ comment, body: commentBody(comment, converted) })),
      losses: [...description.losses, ...comments.flatMap(({ converted }) => converted.losses)],
      source: issue,
    });
  }
  return {
    issues: structure.order.map((ref) => planned.get(ref)).filter((entry) => entry !== undefined),
    droppedLinks: structure.dropped.filter((ref) => planned.has(ref)),
  };
}
