import {
  clip,
  headerLine as coreHeaderLine,
  firstLine,
  type IssueStatus,
  isoDay,
  parseHeader as parseCoreHeader,
  planStructure,
  TEXT_MAX,
  TITLE_MAX,
} from '../../import-core/src/index.ts';
import type { GhComment, GhIssue } from './github.ts';

// The pure part of the import: how a GitHub issue becomes a Thrustq issue. Nothing here reads or writes anything, so
// every rule has a test and the dry run prints exactly what the real run would do. What every importer shares (the
// limits, `clip`, `labelColor`, the mapping file, the structure rule) is in `scripts/import-core`.

export {
  clip,
  LABEL_NAME_MAX,
  type LabelColor,
  labelColor,
  type Mapping,
  parseMapping,
  TEXT_MAX,
  TITLE_MAX,
} from '../../import-core/src/index.ts';

import type { Mapping } from '../../import-core/src/index.ts';

export type { IssueStatus };

/** open is Todo, closed as "not planned" is Canceled, as a duplicate is Duplicate, any other closed issue is Done. */
export function importStatus(issue: Pick<GhIssue, 'state' | 'stateReason'>): IssueStatus {
  if (issue.state === 'open') return 'todo';
  if (issue.stateReason === 'duplicate') return 'duplicate';
  return issue.stateReason === 'not_planned' ? 'canceled' : 'done';
}

/** The line the importer finds its own issues by. */
export const headerLine = (url: string, number: number): string => coreHeaderLine('GitHub', `#${number}`, url);

/** The number in the first line of a description, when that line is the header of `repoUrl`'s issues; else null. */
export function parseHeader(description: string, repoUrl: string): number | null {
  const found = parseCoreHeader('GitHub', description);
  const number = found ? /^#(\d+)$/.exec(found.id)?.[1] : undefined;
  // In any letter case: an earlier run may have written the repository as it was typed.
  const ours = `${repoUrl}/issues/${Number(number)}`.toLowerCase();
  return found && number !== undefined && found.url.toLowerCase() === ours ? Number(number) : null;
}

/** `owner/name` of a GitHub issue's address, as the address writes it. */
export const repoOfIssueUrl = (url: string): string | null =>
  /^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/\d+$/i.exec(url)?.[1] ?? null;

/** `owner/name` as the header of a description writes it. */
export const headerRepo = (description: string): string | null =>
  repoOfIssueUrl(parseCoreHeader('GitHub', description)?.url ?? '');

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
  firstLine(existingBody).trimEnd() === commentLine(comment);

export interface PlannedIssue {
  readonly number: number;
  readonly title: string;
  readonly description: string;
  readonly status: IssueStatus;
  /** Names as GitHub has them. */
  readonly labels: readonly string[];
  /** The sub-issue link Thrustq keeps: the issue's number on GitHub, or null for a top-level issue. */
  readonly parentNumber: number | null;
  /** The mapped GitHub label that picks the project, or null. A sub-issue without one goes with its parent. */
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

// Space within a line: `^` is every line's start here, and space that runs over lines would be read again from each.
const PART_OF_LINE = /^[^\S\r\n\u2028\u2029]*(?:>[^\S\r\n\u2028\u2029]*)?Part of #(\d+)/im;

function partOfLine(body: string): number | null {
  const found = PART_OF_LINE.exec(body);
  return found ? Number(found[1]) : null;
}

/**
 * The structure rule (`planStructure` in the core). GitHub nests issues as deep as it likes; Thrustq has one level: an
 * issue keeps its GitHub parent as its Thrustq parent unless it has sub-issues of its own, then it is top-level and the
 * parent stays in its header, where the full chain of parents is.
 */
export function buildPlan(
  repoUrl: string,
  issues: readonly GhIssue[],
  comments: readonly GhComment[],
  mapping: Mapping,
): Plan {
  const byNumber = [...issues].sort((a, b) => a.number - b.number);
  const known = new Set(byNumber.map((issue) => issue.number));
  const structure = planStructure(
    byNumber.map((issue) => {
      const parent = githubParent(issue, known);
      return { ref: String(issue.number), parentRef: parent === null ? null : String(parent) };
    }),
  );

  const labelOrder = Object.keys(mapping.projects).map((label) => label.toLowerCase());
  const byIssue = new Map<number, GhComment[]>();
  for (const comment of comments)
    byIssue.set(comment.issueNumber, [...(byIssue.get(comment.issueNumber) ?? []), comment]);

  const byId = new Map(byNumber.map((issue) => [issue.number, issue]));
  /** The mapped label of an issue that picks its project, or null. */
  const labelOf = (number: number): string | null => {
    const names = new Set(byId.get(number)?.labels.map((entry) => entry.name.toLowerCase()));
    return labelOrder.find((label) => names.has(label)) ?? null;
  };

  const planned = new Map<number, PlannedIssue>();
  for (const issue of byNumber) {
    const ref = String(issue.number);
    const parent = structure.parentOf.get(ref) ?? null;
    // An issue made top-level although GitHub has a parent for it (it has sub-issues of its own) goes where that
    // parent goes, unless it has a label of its own.
    const placedBy = parent === null ? [issue.number, ...structure.ancestorsOf(ref).map(Number)] : [issue.number];
    const projectLabel = placedBy.map(labelOf).find((label) => label !== null) ?? null;
    planned.set(issue.number, {
      number: issue.number,
      title: clip(issue.title.trim() === '' ? `GitHub issue #${issue.number}` : issue.title.trim(), TITLE_MAX),
      description: describe(repoUrl, issue, structure.ancestorsOf(ref).map(Number)),
      status: importStatus(issue),
      labels: issue.labels.map((entry) => entry.name),
      parentNumber: parent === null ? null : Number(parent),
      projectLabel,
      comments: byIssue.get(issue.number) ?? [],
      source: issue,
    });
  }
  return {
    issues: structure.order.map((ref) => planned.get(Number(ref))).filter((entry) => entry !== undefined),
    droppedLinks: structure.dropped.map(Number),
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
