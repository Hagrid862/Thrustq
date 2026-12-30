import {
  clip,
  commentLinePattern,
  headerLine as coreHeaderLine,
  escapeRegExp,
  type IssuePriority,
  type IssueStatus,
  isoDay,
  type Mapping,
  type PlannedRelation,
  parseHeader as parseCoreHeader,
  planStructure,
  TEXT_MAX,
  TITLE_MAX,
  type Unreadable,
  unreadableLinks,
} from '../../import-core/src/index.ts';
import type { LinearComment, LinearIssue, LinearLabel, LinearRelation, PlacedIssue, RelationType } from './linear.ts';

// The pure part of the import: how a Linear issue becomes a Thrustq issue. Nothing here reads or writes anything, so
// every rule has a test and the dry run prints exactly what the real run would do. What every importer shares (the
// limits, `clip`, the mapping file, the structure rule) is in `scripts/import-core`.

/**
 * A state of Linear has a type, and the type decides: triage is Triage, backlog is Backlog, unstarted is Todo, started is
 * In Progress, completed is Done, canceled is Canceled and duplicate is Duplicate. A started state whose name says
 * "review" ("In Review", "Code review") is In Review. A type this script does not know is Backlog, and counted.
 */
export function importStatus(state: { readonly name: string; readonly type: string }): {
  readonly status: IssueStatus;
  readonly guessed: boolean;
} {
  switch (state.type) {
    case 'triage':
      return { status: 'triage', guessed: false };
    case 'backlog':
      return { status: 'backlog', guessed: false };
    case 'unstarted':
      return { status: 'todo', guessed: false };
    case 'started':
      return { status: /\breview/i.test(state.name) ? 'in_review' : 'in_progress', guessed: false };
    case 'completed':
      return { status: 'done', guessed: false };
    case 'canceled':
      return { status: 'canceled', guessed: false };
    case 'duplicate':
      return { status: 'duplicate', guessed: false };
    default:
      return { status: 'backlog', guessed: true };
  }
}

/** 1 urgent, 2 high, 3 medium, 4 low, 0 (or anything else) no priority. */
export function importPriority(priority: number): IssuePriority {
  switch (priority) {
    case 1:
      return 'urgent';
    case 2:
      return 'high';
    case 3:
      return 'medium';
    case 4:
      return 'low';
    default:
      return 'none';
  }
}

/** The line the importer finds its own issues by: `Imported from Linear ENG-123 · <url>`. */
export const headerLine = (issue: Pick<LinearIssue, 'identifier' | 'url'>): string =>
  coreHeaderLine('Linear', issue.identifier, issue.url);

/**
 * The identifier in the first line of a description, when that line is the header of an issue of this workspace; else
 * null. The part of the url after the identifier is the title's slug, which changes when the title does, so it is not
 * compared.
 */
export function parseHeader(description: string, urlKey: string): string | null {
  const found = parseCoreHeader('Linear', description);
  if (!found || !/^[A-Za-z][A-Za-z0-9]*-\d+$/.test(found.id)) return null;
  const base = `https://linear.app/${urlKey}/issue/${found.id}`;
  return found.url === base || found.url.startsWith(`${base}/`) ? found.id : null;
}

export const commentLine = (comment: Pick<LinearComment, 'author' | 'createdAt' | 'url'>): string =>
  `**${comment.author}** commented on ${isoDay(comment.createdAt)} · [Linear](${comment.url})`;

/**
 * The first line this comment had in an earlier run too: another author (renamed since), and another slug of the title in
 * the link (`/issue/ENG-1/the-title#comment-6b0720b5`). The workspace and the comment's part of the link stay. Undefined
 * for a link of another shape: only the whole line says it then.
 */
export function commentPattern({ url }: Pick<LinearComment, 'url'>): RegExp | undefined {
  const found = /^(https:\/\/[^/]+\/[^/]+\/issue\/)[^#]*(#comment-[^#]+)$/.exec(url);
  if (found?.[1] === undefined || found[2] === undefined) return undefined;
  return commentLinePattern('Linear', `${escapeRegExp(found[1])}[^\\s#]*${escapeRegExp(found[2])}`);
}

/** A comment of Thrustq made from a Linear one: the author is named in the text, the link says where it came from. */
export function commentBody(comment: LinearComment): string {
  const text = comment.body.trim() === '' ? '_(no text)_' : comment.body;
  return clip(`${commentLine(comment)}\n\n${text}`, TEXT_MAX);
}

const RELATION_WORDS: Readonly<Record<RelationType, string>> = {
  blocks: 'Blocks',
  blocked_by: 'Blocked by',
  related: 'Related',
  duplicate_of: 'Duplicate of',
  duplicated_by: 'Duplicated by',
  similar: 'Similar to',
};
const RELATION_ORDER: readonly RelationType[] = [
  'blocks',
  'blocked_by',
  'duplicate_of',
  'duplicated_by',
  'related',
  'similar',
];

const relationFacts = (relations: readonly LinearRelation[]): string[] =>
  RELATION_ORDER.flatMap((type) => {
    const identifiers = [...new Set(relations.filter((entry) => entry.type === type).map((entry) => entry.identifier))];
    return identifiers.length === 0 ? [] : [`${RELATION_WORDS[type]}: ${identifiers.join(', ')}`];
  });

/**
 * The relations Thrustq has too, as the issue reads them. `similar` is a suggestion of Linear, not a link a person made,
 * and Thrustq has no such type: it stays in the header only.
 */
export const relationsOf = (issue: Pick<LinearIssue, 'relations'>): PlannedRelation[] =>
  issue.relations.flatMap((entry) => (entry.type === 'similar' ? [] : [{ type: entry.type, ref: entry.identifier }]));

const cycleFact = (cycle: NonNullable<LinearIssue['cycle']>): string => {
  const name = cycle.name ?? `Cycle ${cycle.number}`;
  const dates = cycle.startsAt && cycle.endsAt ? ` (${isoDay(cycle.startsAt)} to ${isoDay(cycle.endsAt)})` : '';
  return `Cycle: ${name}${dates}`;
};

/**
 * The description: the header and the facts Thrustq has no field for, then the Linear description unchanged. Thrustq
 * has no assignee that is not a person of the workspace, no estimate and no cycle to import into, so those are here. The
 * relations are named too: the run makes them as Thrustq relations, but only between issues that are both in Thrustq.
 */
export function describe(issue: LinearIssue, ancestors: readonly string[]): string {
  const facts = [`Opened ${isoDay(issue.createdAt)}${issue.creator ? ` by ${issue.creator}` : ''}`];
  if (issue.completedAt) facts.push(`Completed ${isoDay(issue.completedAt)}`);
  if (issue.canceledAt) facts.push(`Canceled ${isoDay(issue.canceledAt)}`);
  if (issue.archivedAt) facts.push(`Archived in Linear ${isoDay(issue.archivedAt)}`);
  facts.push(`Linear state: ${issue.state.name}`);
  facts.push(`Linear team: ${issue.team.name} (${issue.team.key})`);
  if (issue.project) facts.push(`Linear project: ${issue.project}`);
  if (ancestors.length > 0) facts.push(`Linear parents: ${ancestors.join(' › ')}`);
  if (issue.assignee) facts.push(`Assignee: ${issue.assignee}`);
  if (issue.estimate !== null) facts.push(`Estimate: ${issue.estimate}`);
  if (issue.cycle) facts.push(cycleFact(issue.cycle));
  if (issue.dueDate) facts.push(`Due ${isoDay(issue.dueDate)}`);
  facts.push(...relationFacts(issue.relations));
  const header = [headerLine(issue), '', ...facts.map((fact) => `- ${fact}`)];
  const body = issue.description.trim() === '' ? '' : `\n\n---\n\n${issue.description}`;
  return clip(`${header.join('\n')}${body}`, TEXT_MAX);
}

export interface PlannedIssue {
  readonly identifier: string;
  readonly title: string;
  readonly description: string;
  readonly status: IssueStatus;
  readonly priority: IssuePriority;
  readonly labels: readonly LinearLabel[];
  /** Made as Thrustq relations once both issues exist. */
  readonly relations: readonly PlannedRelation[];
  /** The sub-issue link Thrustq keeps: the identifier of the parent, or null for a top-level issue. */
  readonly parentIdentifier: string | null;
  /** The key of `mapping.projects` that picks the issue's project, or null: Triage, or the parent's project. */
  readonly projectKey: string | null;
  /** Set when which project it is cannot be told: the issues above it, nearest first (`placeBy` of the core). */
  readonly placeBy?: readonly string[];
  /** Set for a top-level issue that goes where something above it goes (`follows` of the core). */
  readonly follows?: readonly string[];
  /** Oldest first. */
  readonly comments: readonly LinearComment[];
  readonly source: LinearIssue;
}

export interface Plan {
  /** In the order they are made: a parent, then its sub-issues, so a limit never cuts a sub-issue from its parent. */
  readonly issues: readonly PlannedIssue[];
  /** Parent links Linear has and Thrustq cannot keep (an issue has one level of sub-issues), by identifier. */
  readonly droppedLinks: readonly string[];
}

/**
 * Where a top-level issue goes: the Thrustq project the mapping gives its Linear project (by name), else its Linear team
 * (by key, then by name), else null for the Triage project of `triageTeam`. Any case. Returns the key as the mapping
 * has it.
 */
export function projectKeyOf(issue: Pick<PlacedIssue, 'project' | 'team'>, mapping: Mapping): string | null {
  return mappedKey([issue.project, issue.team.key, issue.team.name], mapping);
}

/** The first of the names the mapping has, in any case, as the mapping has it; else null. */
function mappedKey(candidates: readonly (string | null)[], mapping: Mapping): string | null {
  const keys = new Map(Object.keys(mapping.projects).map((key) => [key.toLowerCase(), key]));
  for (const candidate of candidates) {
    const found = candidate === null ? undefined : keys.get(candidate.toLowerCase());
    if (found !== undefined) return found;
  }
  return null;
}

/**
 * Whether a sub-issue goes where its parent goes: no mapping names its own Linear project, and it is in the parent's
 * team (an identifier starts with the key of its team) or no mapping names its team. A mapped team does not take it from
 * a parent in the same team: the parent's project may be one that fewer people see.
 */
const goesWithParent = (issue: PlacedIssue, mapping: Mapping): boolean =>
  issue.parentIdentifier !== null &&
  mappedKey([issue.project], mapping) === null &&
  (issue.parentIdentifier.startsWith(`${issue.team.key}-`) ||
    mappedKey([issue.team.key, issue.team.name], mapping) === null);

/**
 * The issue whose mapping places `issue`: itself, or the nearest one above it that it does not go with, with the refs
 * `above` `issue` up to it. When one on the way could not be read, its project cannot be told: then `unknown` has the
 * refs above `issue` up to that one.
 */
function placedBy(
  issue: PlacedIssue,
  byRef: ReadonlyMap<string, PlacedIssue>,
  mapping: Mapping,
): { readonly by: PlacedIssue; readonly above: readonly string[] } | { readonly unknown: readonly string[] } {
  let current = issue;
  const above: string[] = [];
  const seen = new Set([issue.identifier]);
  for (;;) {
    // Its own Linear project decides when it is mapped, whatever else of it could not be read.
    if (current.partlyRead && mappedKey([current.project], mapping) === null) return { unknown: above };
    const ref = current.parentIdentifier;
    if (ref === null || seen.has(ref) || !goesWithParent(current, mapping)) return { by: current, above };
    above.push(ref);
    seen.add(ref);
    const parent = byRef.get(ref);
    if (parent === undefined) return { unknown: above };
    current = parent;
  }
}

/**
 * The parents to look up: those that are neither in `issues` nor in `notImported` and whose place decides where one of
 * `issues` goes, the next one up each such chain. No other parent is asked for.
 */
export function parentsToRead(
  issues: readonly PlacedIssue[],
  mapping: Mapping,
  notImported: readonly PlacedIssue[] = [],
): string[] {
  const byRef = new Map([...notImported, ...issues].map((issue) => [issue.identifier, issue]));
  const refs = new Set<string>();
  for (const issue of issues) {
    const placed = placedBy(issue, byRef, mapping);
    const ref = 'unknown' in placed ? placed.unknown.at(-1) : undefined;
    if (ref !== undefined && !byRef.has(ref)) refs.add(ref);
  }
  return [...refs];
}

/**
 * The structure rule (`planStructure` in the core). Linear nests sub-issues as deep as it likes; Thrustq has one level:
 * an issue keeps its Linear parent as its Thrustq parent unless it has sub-issues of its own, then it is top-level and
 * the parent stays in its header, where the full chain is. A parent that is not among the issues (another team that was
 * not asked for) is named in the header too.
 */
export function buildPlan(
  issues: readonly LinearIssue[],
  mapping: Mapping,
  unreadable: readonly Unreadable[] = [],
  notImported: readonly PlacedIssue[] = [],
): Plan {
  const left = unreadableLinks(unreadable);
  const known = new Set([...issues.map((issue) => issue.identifier), ...left.map((link) => link.ref)]);
  const structure = planStructure([
    ...issues.map((issue) => ({ ref: issue.identifier, parentRef: issue.parentIdentifier })),
    ...left,
  ]);
  // An issue that is not imported (in the trash, of a team that is left out) still says where its sub-issues go.
  const byRef = new Map([...notImported, ...issues].map((issue) => [issue.identifier, issue]));
  const planned = new Map<string, PlannedIssue>();
  for (const issue of issues) {
    const ref = issue.identifier;
    const parent = structure.parentOf.get(ref) ?? null;
    const ancestors = structure.ancestorsOf(ref);
    if (issue.parentIdentifier !== null && !known.has(issue.parentIdentifier)) ancestors.push(issue.parentIdentifier);
    const placed = placedBy(issue, byRef, mapping);
    planned.set(ref, {
      identifier: ref,
      title: clip(issue.title.trim() === '' ? `Linear issue ${ref}` : issue.title.trim(), TITLE_MAX),
      description: describe(issue, ancestors),
      status: importStatus(issue.state).status,
      priority: importPriority(issue.priority),
      labels: issue.labels,
      relations: relationsOf(issue),
      parentIdentifier: parent,
      // A sub-issue that stays one follows where its parent is in Thrustq; one made top-level, where its parent would.
      projectKey:
        (parent !== null && goesWithParent(issue, mapping)) || 'unknown' in placed
          ? null
          : projectKeyOf(placed.by, mapping),
      ...('unknown' in placed ? { placeBy: placed.unknown } : {}),
      // A sub-issue made top-level (or whose parent is not imported) still follows where what it goes with is now.
      ...(parent === null && 'above' in placed && placed.above.length > 0 ? { follows: placed.above } : {}),
      comments: issue.comments,
      source: issue,
    });
  }
  return {
    issues: structure.order.map((ref) => planned.get(ref)).filter((entry) => entry !== undefined),
    droppedLinks: structure.dropped.filter((ref) => planned.has(ref)),
  };
}
