import { ISSUE_TITLE_MAX_LENGTH, type IssueStatus, isClosedStatus, MARKDOWN_MAX_LENGTH } from '@thrustq/shared';

// How an issue's two sides are brought together (docs/architecture/github-app.md). Pure functions, no database and no
// network. Each side is compared only with what was last seen on that same side, so a text that GitHub or this code
// rewrites (line endings, a cut, a mention) is not read as a change made by a person.

/** GitHub takes no longer title, issue body or comment. */
export const GITHUB_TITLE_MAX = 256;
export const GITHUB_BODY_MAX = 65_536;

export type GithubState = 'open' | 'closed';
export type GithubStateReason = 'completed' | 'not_planned' | null;

/** A GitHub issue as it was last seen. `body` is normalized (`fromGithubText`). */
export interface GithubSnapshot {
  readonly title: string;
  readonly body: string;
  readonly state: GithubState;
  readonly stateReason: GithubStateReason;
  readonly labels: readonly string[];
  /** GitHub's user ids. */
  readonly assignees: readonly number[];
}

/** A Thrustq issue as it was last seen. */
export interface LocalSnapshot {
  readonly title: string;
  readonly description: string;
  readonly status: IssueStatus;
  readonly labels: readonly string[];
  readonly assigneeId: string | null;
  /**
   * Fields changed here while nothing was sent (a pause for privacy). GitHub does not overwrite them; they go there again
   * once changed again here.
   */
  readonly kept?: readonly KeptField[];
}

export type KeptField = 'title' | 'description' | 'status' | 'assigneeId';
const KEPT: readonly KeptField[] = ['title', 'description', 'status', 'assigneeId'];

/** What is kept after a pause: what was before, and everything that changed meanwhile. */
export const keptAfterPause = (seen: LocalSnapshot | null, now: LocalSnapshot): KeptField[] =>
  KEPT.filter((field) => seen?.kept?.includes(field) || (seen !== null && seen[field] !== now[field]));

/** What stays kept once the two sides were brought together: what was not changed (and so not sent) since. */
export const stillKept = (seen: LocalSnapshot | null, now: LocalSnapshot): KeptField[] =>
  (seen?.kept ?? []).filter((field) => seen?.[field] === now[field]);

const MARKER = /<!--\s*thrustq:(issue|comment):[0-9a-f-]{36}\s*-->/gi;

/** The hidden line that says which row the app made something for, to find it again after a run that died. */
export const marker = (kind: 'issue' | 'comment', id: string): string => `<!-- thrustq:${kind}:${id} -->`;

export const hasMarker = (text: string | null | undefined, kind: 'issue' | 'comment', id: string): boolean =>
  (text ?? '').includes(marker(kind, id));

/** GitHub's text as Thrustq keeps it: without the markers, with `\n` line endings and no NUL. */
export const fromGithubText = (text: string | null | undefined): string =>
  (text ?? '')
    .replaceAll('\u0000', '')
    .replace(/\r\n?/g, '\n')
    .replace(MARKER, '')
    .trimEnd()
    .slice(0, MARKDOWN_MAX_LENGTH);

export const fromGithubTitle = (title: string): string =>
  title.replaceAll('\u0000', '').trim().slice(0, ISSUE_TITLE_MAX_LENGTH).trim() || 'Untitled';

/** A mention of a member is their name: the link means nothing on GitHub, and `@name` there is someone else. */
export const plainMentions = (markdown: string): string =>
  markdown.replace(/\[@?((?:\\.|[^\\\]])*)\]\(mention:[0-9a-f-]+\)/gi, (_, name: string) =>
    name.replace(/\\(.)/g, '$1').replaceAll('&#96;', '`'),
  );

/** `text` for GitHub, with `head` before it and `tail` after it, cut so that all fit in one issue or comment. */
export function toGithubBody(text: string, tail = '', head = ''): string {
  const end = tail ? `\n\n${tail}` : '';
  return `${head}${plainMentions(text).slice(0, GITHUB_BODY_MAX - head.length - end.length)}${end}`;
}

/** Whether GitHub holds less of this description than Thrustq does (`toGithubBody` adds a marker to it). */
const isCut = (description: string) => plainMentions(description).length > GITHUB_BODY_MAX - 100;

/** GitHub takes no longer label name. */
export const GITHUB_LABEL_MAX = 50;

export const fitsGithub = (label: string): boolean => label.length <= GITHUB_LABEL_MAX;

export interface GithubStatus {
  readonly state: GithubState;
  readonly stateReason: GithubStateReason;
}

/** What a status is on GitHub: Done is closed as completed, Canceled and Duplicate as not planned, the rest open. */
export function githubStatusOf(status: IssueStatus): GithubStatus {
  if (status === 'done') return { state: 'closed', stateReason: 'completed' };
  if (isClosedStatus(status)) return { state: 'closed', stateReason: 'not_planned' };
  return { state: 'open', stateReason: null };
}

const sameStatus = (a: GithubStatus, b: GithubStatus) =>
  a.state === b.state && (a.state === 'open' || (a.stateReason ?? 'completed') === (b.stateReason ?? 'completed'));

/** The status an issue takes for a change of state on GitHub, or `null` when the one it has already says it. */
export function statusFromGithub(github: GithubStatus, current: IssueStatus): IssueStatus | null {
  if (sameStatus(githubStatusOf(current), github)) return null;
  if (github.state === 'open') return 'todo';
  return github.stateReason === 'not_planned' ? 'canceled' : 'done';
}

export interface SetChange<T> {
  readonly added: readonly T[];
  readonly removed: readonly T[];
}

/** What was added to and removed from a set since `before`. Labels compare by name, case aside. */
export function setChange<T>(before: readonly T[], after: readonly T[], keyOf: (value: T) => unknown): SetChange<T> {
  const had = new Set(before.map(keyOf));
  const has = new Set(after.map(keyOf));
  return {
    added: after.filter((value) => !had.has(keyOf(value))),
    removed: before.filter((value) => !has.has(keyOf(value))),
  };
}

export const labelKey = (name: string): string => name.trim().toLowerCase();

/** What to write into Thrustq and what to send to GitHub. A field in neither is as it was. */
export interface Merge {
  readonly toLocal: {
    title?: string;
    description?: string;
    /** The description changed on GitHub and is left as it is here, being longer than GitHub takes. */
    tooLong?: boolean;
    status?: GithubStatus;
    addLabels: readonly string[];
    removeLabels: readonly string[];
    /** Set when the assignees on GitHub changed: theirs as they are now, and as they were. */
    assignees?: { now: readonly number[]; before: readonly number[] };
  };
  readonly toGithub: {
    title?: string;
    body?: string;
    status?: GithubStatus;
    addLabels: readonly string[];
    removeLabels: readonly string[];
    /** Set when the assignee here changed: who it is now and was. */
    assignee?: { now: string | null; before: string | null };
  };
}

/**
 * One three-way merge of an issue. `push` is off for a sync that only brings GitHub's issues over. A field changed here
 * is never overwritten: it goes to GitHub as Thrustq has it, or stays here where nothing is sent. GitHub keeps a history
 * of its edits, Thrustq would lose the text for good. Labels merge one by one, so what only one side has stays.
 */
export function mergeIssue(
  github: GithubSnapshot,
  local: LocalSnapshot,
  seen: { readonly github: GithubSnapshot; readonly local: LocalSnapshot },
  push: boolean,
): Merge {
  const toLocal: Merge['toLocal'] = { addLabels: [], removeLabels: [] };
  const toGithub: Merge['toGithub'] = { addLabels: [], removeLabels: [] };
  const kept = new Set<KeptField>(seen.local.kept);

  if (local.title !== seen.local.title) {
    const title = local.title.slice(0, GITHUB_TITLE_MAX);
    if (push && title !== github.title) toGithub.title = title;
  } else if (!kept.has('title') && github.title !== seen.github.title) {
    toLocal.title = github.title;
  }

  if (local.description !== seen.local.description) {
    const body = fromGithubText(toGithubBody(local.description));
    if (push && body !== github.body) toGithub.body = toGithubBody(local.description);
  } else if (!kept.has('description') && github.body !== seen.github.body) {
    // What GitHub holds of a longer text is only its start: an edit of that would cut the text here.
    if (isCut(local.description)) toLocal.tooLong = true;
    else toLocal.description = github.body;
  }

  if (!sameStatus(githubStatusOf(local.status), githubStatusOf(seen.local.status))) {
    const status = githubStatusOf(local.status);
    if (push && !sameStatus(status, github)) toGithub.status = status;
  } else if (!kept.has('status') && !sameStatus(github, seen.github)) {
    toLocal.status = { state: github.state, stateReason: github.stateReason };
  }

  const fromThere = setChange(seen.github.labels, github.labels, labelKey);
  toLocal.addLabels = fromThere.added;
  toLocal.removeLabels = fromThere.removed;
  if (push) {
    const fromHere = setChange(seen.local.labels, local.labels, labelKey);
    const there = new Set(github.labels.map(labelKey));
    toGithub.addLabels = fromHere.added.filter((name) => fitsGithub(name) && !there.has(labelKey(name)));
    toGithub.removeLabels = fromHere.removed.filter((name) => there.has(labelKey(name)));
  }

  if (local.assigneeId !== seen.local.assigneeId) {
    if (push) toGithub.assignee = { now: local.assigneeId, before: seen.local.assigneeId };
  } else if (!kept.has('assigneeId')) {
    const changed = setChange(seen.github.assignees, github.assignees, (id) => id);
    if (changed.added.length > 0 || changed.removed.length > 0) {
      toLocal.assignees = { now: github.assignees, before: seen.github.assignees };
    }
  }

  return { toLocal, toGithub };
}
