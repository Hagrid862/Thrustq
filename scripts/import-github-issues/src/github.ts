import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

// Reads the issues and comments of a repository with the GitHub CLI (`gh api`), so the importer never holds a GitHub
// token: `gh` has its own login. Pull requests are in the same list on GitHub and are left out here.

const run = promisify(execFile);

/** What the importer needs of a GitHub issue. */
export interface GhIssue {
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly state: 'open' | 'closed';
  /** `completed`, `not_planned`, `duplicate`, `reopened`, or null (closed before GitHub had reasons). */
  readonly stateReason: string | null;
  readonly url: string;
  readonly createdAt: string;
  readonly closedAt: string | null;
  readonly author: string;
  readonly assignees: readonly string[];
  readonly labels: readonly { readonly name: string; readonly color: string }[];
  /** The native parent (GitHub sub-issues), or null. */
  readonly parentNumber: number | null;
}

export interface GhComment {
  readonly id: number;
  readonly issueNumber: number;
  readonly author: string;
  readonly createdAt: string;
  readonly url: string;
  readonly body: string;
}

export interface GhData {
  readonly issues: readonly GhIssue[];
  readonly comments: readonly GhComment[];
  /** How many pull requests the list had: counted, not imported. */
  readonly pullRequests: number;
}

/** Runs `gh` with these arguments and answers its output. Replaced in tests. */
export type Gh = (args: readonly string[]) => Promise<string>;

export const runGh: Gh = async (args) => {
  try {
    const { stdout } = await run('gh', [...args], { maxBuffer: 256 * 1024 * 1024 });
    return stdout;
  } catch (error) {
    // gh's own message is useful ("not logged in", "Not Found"), and it never prints the token.
    const detail = error instanceof Error && 'stderr' in error ? String(error.stderr).trim() : '';
    throw new Error(`gh ${args[0] ?? ''} failed${detail ? `: ${detail}` : ''}`);
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

function parseNumberFromUrl(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const found = /\/(\d+)$/.exec(value);
  return found ? Number(found[1]) : null;
}

/** The number of the native parent, or null: GitHub allows one in another repository, where numbers mean other issues. */
function parentNumberOf(raw: Record<string, unknown>): number | null {
  const number = parseNumberFromUrl(raw.parent_issue_url);
  const here = `${text(raw.repository_url)}/issues/${number}`;
  return text(raw.parent_issue_url).toLowerCase() === here.toLowerCase() ? number : null;
}

function toIssue(raw: Record<string, unknown>): GhIssue {
  const number = raw.number;
  if (typeof number !== 'number') throw new Error('A GitHub issue without a number');
  const labels = Array.isArray(raw.labels) ? raw.labels : [];
  const assignees = Array.isArray(raw.assignees) ? raw.assignees : [];
  const user = isRecord(raw.user) ? raw.user : {};
  return {
    number,
    title: text(raw.title),
    body: text(raw.body),
    state: raw.state === 'closed' ? 'closed' : 'open',
    stateReason: typeof raw.state_reason === 'string' ? raw.state_reason : null,
    url: text(raw.html_url),
    createdAt: text(raw.created_at),
    closedAt: typeof raw.closed_at === 'string' ? raw.closed_at : null,
    author: text(user.login),
    assignees: assignees.filter(isRecord).map((entry) => text(entry.login)),
    labels: labels
      .filter(isRecord)
      .map((entry) => ({ name: text(entry.name), color: text(entry.color) }))
      .filter((entry) => entry.name !== ''),
    parentNumber: parentNumberOf(raw),
  };
}

function toComment(raw: Record<string, unknown>): GhComment | null {
  const issueNumber = parseNumberFromUrl(raw.issue_url);
  const id = raw.id;
  if (issueNumber === null || typeof id !== 'number') return null;
  const user = isRecord(raw.user) ? raw.user : {};
  return {
    id,
    issueNumber,
    author: text(user.login),
    createdAt: text(raw.created_at),
    url: text(raw.html_url),
    body: text(raw.body),
  };
}

/** `gh api --paginate --slurp` answers an array of pages; this gives the items of all of them. */
function pages(output: string): Record<string, unknown>[] {
  const parsed: unknown = JSON.parse(output);
  if (!Array.isArray(parsed)) throw new Error('gh answered something that is not a list');
  return parsed.flatMap((page) => (Array.isArray(page) ? page : [page])).filter(isRecord);
}

/** Every issue (open and closed) and every comment of `repo` (`owner/name`). */
export async function readGitHub(gh: Gh, repo: string): Promise<GhData> {
  const issueRows = pages(await gh(['api', '--paginate', '--slurp', `repos/${repo}/issues?state=all&per_page=100`]));
  const issues = issueRows.filter((row) => !('pull_request' in row)).map(toIssue);
  const wanted = new Set(issues.map((issue) => issue.number));
  const commentRows = pages(await gh(['api', '--paginate', '--slurp', `repos/${repo}/issues/comments?per_page=100`]));
  const comments = commentRows
    .map(toComment)
    .filter((comment): comment is GhComment => comment !== null && wanted.has(comment.issueNumber))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id);
  return {
    issues: issues.sort((a, b) => a.number - b.number),
    comments,
    pullRequests: issueRows.length - issues.length,
  };
}

/** The repository the current directory belongs to, as `owner/name`. */
export async function currentRepo(gh: Gh): Promise<string> {
  return (await gh(['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'])).trim();
}
