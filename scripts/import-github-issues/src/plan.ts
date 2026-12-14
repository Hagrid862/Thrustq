import type { GhComment, GhIssue } from './github.ts';

// The pure part of the import: how a GitHub issue becomes a Thrustq issue. Nothing here reads or writes anything, so
// every rule has a test and the dry run prints exactly what the real run would do.

export type IssueStatus = 'todo' | 'done' | 'canceled';
export type LabelColor = 'red' | 'blue' | 'purple' | 'orange' | 'green';

/** The limits of the API (`packages/shared`): a title is at most 255 characters, a description or comment 100,000. */
export const TITLE_MAX = 255;
export const TEXT_MAX = 100_000;
export const LABEL_NAME_MAX = 80;

export interface Mapping {
  /** The team whose Triage project takes the issues no label maps to a project. */
  readonly triageTeam: string;
  /** GitHub label (any case) to the name or prefix of a Thrustq project. The first label listed here wins. */
  readonly projects: Readonly<Record<string, string>>;
}

/** Checks the owner's mapping file and says what is wrong with it in one message. */
export function parseMapping(value: unknown): Mapping {
  const problems: string[] = [];
  const record = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const triageTeam = typeof record.triageTeam === 'string' ? record.triageTeam.trim() : '';
  if (triageTeam === '') problems.push('"triageTeam" must be the name of a team');
  const projects: Record<string, string> = {};
  if (typeof record.projects !== 'object' || record.projects === null || Array.isArray(record.projects)) {
    problems.push('"projects" must map a GitHub label to the name or prefix of a project');
  } else {
    for (const [label, project] of Object.entries(record.projects)) {
      if (typeof project !== 'string' || project.trim() === '') problems.push(`"projects.${label}" must be a name`);
      else projects[label] = project.trim();
    }
  }
  const unknown = Object.keys(record).filter((key) => key !== 'triageTeam' && key !== 'projects');
  if (unknown.length > 0) problems.push(`unknown key ${unknown.map((key) => `"${key}"`).join(', ')}`);
  if (problems.length > 0) throw new Error(`The mapping file is not valid: ${problems.join('; ')}`);
  return { triageTeam, projects };
}

/** open is Todo, closed as "not planned" (or as a duplicate) is Canceled, any other closed issue is Done. */
export function importStatus(issue: Pick<GhIssue, 'state' | 'stateReason'>): IssueStatus {
  if (issue.state === 'open') return 'todo';
  return issue.stateReason === 'not_planned' || issue.stateReason === 'duplicate' ? 'canceled' : 'done';
}

// Thrustq has five label colours. A GitHub label gets the one of its hue (yellow counts as orange, pink as purple,
// grey and white as blue), so the same label always gets the same colour.
export function labelColor(hex: string): LabelColor {
  const found = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!found) return 'blue';
  const [r, g, b] = [found[1], found[2], found[3]].map((part) => Number.parseInt(part ?? '0', 16) / 255) as [
    number,
    number,
    number,
  ];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const spread = max - min;
  // Grey, white and black have no hue.
  if (spread < 0.12) return 'blue';
  let hue: number;
  if (max === r) hue = (60 * ((g - b) / spread) + 360) % 360;
  else if (max === g) hue = 60 * ((b - r) / spread) + 120;
  else hue = 60 * ((r - g) / spread) + 240;
  if (hue < 20 || hue >= 345) return 'red';
  if (hue < 70) return 'orange';
  if (hue < 185) return 'green';
  if (hue < 250) return 'blue';
  return 'purple';
}

/** Cuts text to `max` characters (code points) with an ellipsis, so a limit never loses the whole import of an issue. */
export function clip(value: string, max: number): string {
  const points = [...value];
  return points.length <= max ? value : `${points.slice(0, max - 1).join('')}…`;
}

const isoDay = (value: string): string => value.slice(0, 10);

/** The line the importer finds its own issues by. */
export const headerLine = (url: string, number: number): string => `Imported from GitHub #${number} · ${url}`;

/** The number in the first line of a description, when that line is the header of `repoUrl`'s issues; else null. */
export function parseHeader(description: string, repoUrl: string): number | null {
  const firstLine = description.split('\n', 1)[0]?.trim() ?? '';
  const found = /^Imported from GitHub #(\d+) · (\S+)$/.exec(firstLine);
  if (!found) return null;
  const number = Number(found[1]);
  return found[2] === `${repoUrl}/issues/${number}` ? number : null;
}

export const commentLine = (comment: Pick<GhComment, 'author' | 'createdAt' | 'url'>): string =>
  `**@${comment.author}** commented on ${isoDay(comment.createdAt)} · [GitHub](${comment.url})`;

/** A comment of Thrustq made from a GitHub one: the author is named in the text, the link says where it came from. */
export function commentBody(comment: GhComment): string {
  const head = commentLine(comment);
  const text = comment.body.trim() === '' ? '_(no text)_' : comment.body;
  return clip(`${head}\n\n${text}`, TEXT_MAX);
}

/** Whether a comment already in Thrustq is the import of this GitHub comment. */
export const isImportOf = (existingBody: string, comment: GhComment): boolean =>
  (existingBody.split('\n', 1)[0] ?? '').trimEnd() === commentLine(comment);

export interface PlannedIssue {
  readonly number: number;
  readonly title: string;
  readonly description: string;
  readonly status: IssueStatus;
  /** Names as GitHub has them. */
  readonly labels: readonly string[];
  /** The sub-issue link Thrustq keeps: the issue's number on GitHub, or null for a top-level issue. */
  readonly parentNumber: number | null;
  /** The GitHub label that picked the project, when an issue is top-level and a label is mapped. */
  readonly projectLabel: string | null;
  /** Comments of this issue, oldest first. */
  readonly comments: readonly GhComment[];
  readonly source: GhIssue;
}

export interface Plan {
  /** In the order they are made: a parent, then its sub-issues, so a limit never cuts a sub-issue from its parent. */
  readonly issues: readonly PlannedIssue[];
  /** Sub-issue links GitHub has and Thrustq cannot keep (an issue has one level of sub-issues), by the issue's number. */
  readonly droppedLinks: readonly number[];
}

/** The parent on GitHub: the native sub-issue link, else a `Part of #N` line at the start of the body. */
export function githubParent(issue: GhIssue, known: ReadonlySet<number>): number | null {
  const candidate = issue.parentNumber ?? partOfLine(issue.body);
  return candidate !== null && candidate !== issue.number && known.has(candidate) ? candidate : null;
}

function partOfLine(body: string): number | null {
  const found = /^\s*>?\s*Part of #(\d+)/im.exec(body);
  return found ? Number(found[1]) : null;
}

/**
 * The structure rule. GitHub nests issues as deep as it likes; Thrustq has one level (an issue is top-level or the
 * sub-issue of a top-level one, in the same project). So an issue keeps its GitHub parent as its Thrustq parent unless
 * it has sub-issues of its own: then it is top-level, and the parent stays in its header. The deepest links, which are
 * the pairs people work on, are kept; the full chain of parents is in every header.
 */
export function buildPlan(
  repoUrl: string,
  issues: readonly GhIssue[],
  comments: readonly GhComment[],
  mapping: Mapping,
): Plan {
  const known = new Set(issues.map((issue) => issue.number));
  const parents = new Map<number, number | null>();
  for (const issue of issues) parents.set(issue.number, githubParent(issue, known));
  // The chain of GitHub parents of an issue, nearest first. It stops at a repeat, so a loop never runs for ever.
  const chain = (number: number): number[] => {
    const seen = new Set<number>([number]);
    const out: number[] = [];
    let current = parents.get(number) ?? null;
    while (current !== null && !seen.has(current)) {
      out.push(current);
      seen.add(current);
      current = parents.get(current) ?? null;
    }
    return out;
  };
  // A cycle is impossible on GitHub, but a `Part of #N` line can say anything: an issue that is its own ancestor
  // loses its parent, which breaks the loop.
  const inCycle = (number: number): boolean => {
    const seen = new Set<number>();
    let current = parents.get(number) ?? null;
    while (current !== null && !seen.has(current)) {
      if (current === number) return true;
      seen.add(current);
      current = parents.get(current) ?? null;
    }
    return false;
  };
  for (const issue of issues) if (inCycle(issue.number)) parents.set(issue.number, null);
  const hasChildren = new Set<number>();
  for (const parent of parents.values()) if (parent !== null) hasChildren.add(parent);

  const labelOrder = Object.keys(mapping.projects).map((label) => label.toLowerCase());
  const byIssue = new Map<number, GhComment[]>();
  for (const comment of comments)
    byIssue.set(comment.issueNumber, [...(byIssue.get(comment.issueNumber) ?? []), comment]);

  const dropped: number[] = [];
  const planned = new Map<number, PlannedIssue>();
  for (const issue of issues) {
    const githubParentNumber = parents.get(issue.number) ?? null;
    const kept = githubParentNumber !== null && !hasChildren.has(issue.number);
    if (githubParentNumber !== null && !kept) dropped.push(issue.number);
    const names = new Set(issue.labels.map((entry) => entry.name.toLowerCase()));
    const projectLabel = kept ? null : (labelOrder.find((label) => names.has(label)) ?? null);
    planned.set(issue.number, {
      number: issue.number,
      title: clip(issue.title.trim() === '' ? `GitHub issue #${issue.number}` : issue.title.trim(), TITLE_MAX),
      description: describe(repoUrl, issue, chain(issue.number)),
      status: importStatus(issue),
      labels: issue.labels.map((entry) => entry.name),
      parentNumber: kept ? githubParentNumber : null,
      projectLabel,
      comments: byIssue.get(issue.number) ?? [],
      source: issue,
    });
  }

  // A top-level issue, then its sub-issues, both by number.
  const children = new Map<number, PlannedIssue[]>();
  const top: PlannedIssue[] = [];
  for (const issue of [...planned.values()].sort((a, b) => a.number - b.number)) {
    if (issue.parentNumber === null) top.push(issue);
    else children.set(issue.parentNumber, [...(children.get(issue.parentNumber) ?? []), issue]);
  }
  return {
    issues: top.flatMap((issue) => [issue, ...(children.get(issue.number) ?? [])]),
    droppedLinks: dropped.sort((a, b) => a - b),
  };
}

/** The description: the header, then the GitHub body unchanged. */
export function describe(repoUrl: string, issue: GhIssue, ancestors: readonly number[]): string {
  const facts = [`Opened ${isoDay(issue.createdAt)} by @${issue.author}`];
  if (issue.closedAt) {
    const how =
      issue.stateReason === 'not_planned'
        ? 'as not planned'
        : issue.stateReason === 'duplicate'
          ? 'as a duplicate'
          : '';
    facts.push(`Closed ${isoDay(issue.closedAt)}${how ? ` ${how}` : ''}`);
  }
  if (ancestors.length > 0) facts.push(`GitHub parents: ${ancestors.map((number) => `#${number}`).join(' › ')}`);
  if (issue.assignees.length > 0) facts.push(`Assignees: ${issue.assignees.map((login) => `@${login}`).join(', ')}`);
  const header = [
    headerLine(`${repoUrl}/issues/${issue.number}`, issue.number),
    '',
    ...facts.map((fact) => `- ${fact}`),
  ];
  const body = issue.body.trim() === '' ? '' : `\n\n---\n\n${issue.body}`;
  return clip(`${header.join('\n')}${body}`, TEXT_MAX);
}
