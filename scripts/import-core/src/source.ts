import { firstLine, type IssuePriority, type IssueStatus, type LabelColor, type RelationSide } from './text.ts';

// What a source gives the core. A source reads its own system (with its own credentials, never stored), maps state,
// priority, labels and parent links to the values of Thrustq, and hands over one `ImportSource`. The core does the
// rest: the workspace, the labels, the writes with their keys and pacing, what is already there, the report.

export interface PlannedLabel {
  /** The name as the source has it. The core cuts it to the limit of the API and matches it ignoring case. */
  readonly name: string;
  /** One of Thrustq's five colours (`labelColor` makes it from a hex colour). The first issue that has a label sets it. */
  readonly color: LabelColor;
}

export interface PlannedComment {
  /** Stable id of the comment in the source: part of the `Idempotency-Key`. */
  readonly id: string;
  /** What the failure list says about it, for example its url. */
  readonly label: string;
  /** The text of the Thrustq comment. */
  readonly body: string;
  /**
   * The first line of `body`: how the run finds out a comment is already there, so the same line must come out every
   * time. It names the author and the date, since the author is not a Thrustq user.
   */
  readonly marker: string;
  /**
   * Any other first line that is this comment too, for a source where the author's name or the link in `marker` can
   * change. It matches what does not change: the link's id of the comment.
   */
  readonly markerPattern?: RegExp;
  /** The `id` of the first comment of the thread this one replies in. Leave it out for a source with no threads. */
  readonly parentId?: string;
}

/** Whether the first line of `body`, a comment in Thrustq, says it is this comment of the source. */
export function isCommentOf(comment: PlannedComment, body: string): boolean {
  const line = firstLine(body).trimEnd();
  return line === comment.marker || (comment.markerPattern?.test(line) ?? false);
}

export interface PlannedRelation {
  /** How the issue that lists it reads it: `blocked_by` means the issue of `ref` blocks this one. */
  readonly type: RelationSide;
  /** The `ref` of the other issue. It need not be in this import. */
  readonly ref: string;
}

export interface PlannedIssue {
  /** The id of the issue in the source, stable between runs (`42`, `ENG-42`). Part of the `Idempotency-Key`. */
  readonly ref: string;
  readonly title: string;
  /** Starts with the header line (`headerLine`), which is the identity of the imported issue. */
  readonly description: string;
  readonly status: IssueStatus;
  /**
   * The name of the status in the source, for a source whose people make their own: the status of that name in the
   * issue's team is used (and made when there is none), as long as its category is `status`.
   */
  readonly statusName?: string;
  /** The estimate of the source. It is set when the team's scale has the value. */
  readonly estimate?: number;
  /** Leave it out when the source has no priority: the key is then not sent at all. */
  readonly priority?: IssuePriority;
  readonly labels: readonly PlannedLabel[];
  /** The sub-issue link Thrustq keeps (see `planStructure`), or null for a top-level issue. */
  readonly parentRef: string | null;
  /**
   * A key of `mapping.projects` (any case) that picks the issue's project, or null: Triage, or for a sub-issue its
   * parent's project. A sub-issue whose key names another project than its parent's is made top-level, in its own.
   */
  readonly projectKey: string | null;
  /**
   * Set (with `projectKey` null) when the source cannot tell which project the issue belongs in, as something above it
   * cannot be read: the refs whose project would do, nearest first. It is made where the first of them that is in
   * Thrustq is, and left out when none is, since a guess could show it to more people.
   */
  readonly placeBy?: readonly string[];
  /**
   * For an issue that is not a sub-issue in Thrustq and still goes where something above it goes: those refs, nearest
   * first. A new one is made where the first of them that is in Thrustq is now, unless that is Triage (where the import
   * puts what nothing places), else by `projectKey`.
   */
  readonly follows?: readonly string[];
  /** Oldest first. */
  readonly comments: readonly PlannedComment[];
  /**
   * The relations to other issues, made once both issues are in Thrustq. Both ends may list one: it is made once.
   * Leave it out when the source has none.
   */
  readonly relations?: readonly PlannedRelation[];
  /** Something the verify sample says about the issue in the source's words, such as `, GitHub parent #5`. */
  readonly sampleNote?: string;
}

export interface ImportSource {
  /** Capitalised, as in the header: `GitHub` gives `Imported from GitHub #42 · <url>`. */
  readonly name: string;
  /** The first part of every `Idempotency-Key`: `gh-import`. Keep it under 40 characters. */
  readonly keyPrefix: string;
  /** What the issues are imported from, for the keys and the report: `owner/name`, a Linear team. */
  readonly scope: string;
  /** The line of the report that counts what the source had, such as `GitHub: 8 issues (...)`. */
  readonly summary: string;
  /** In the order they are made: a parent before its sub-issues (`planStructure` gives it). */
  readonly issues: readonly PlannedIssue[];
  /** Issues whose parent link Thrustq could not keep (`planStructure`). Only the count is reported. */
  readonly droppedLinks: readonly string[];
  /**
   * The refs of the issues that could not be read, so are not in `issues`. A sub-issue of one is made only when its
   * parent is in Thrustq already: made without it, it would be top-level, and a later run does not move an issue.
   */
  readonly unreadableRefs?: ReadonlySet<string>;
  /** How a person knows an issue: `#42`. For the progress lines and the failure list. */
  labelOf(ref: string): string;
  /** The ref of the issue an imported description is the import of, when its header is one of this source and scope. */
  refOfHeader(description: string): string | null;
  /**
   * How the header of such a description spells `scope`, for a source where an earlier run may have made its keys of
   * another spelling. Leave it out when a scope is only ever written one way.
   */
  scopeOfHeader?(description: string): string | null;
}
