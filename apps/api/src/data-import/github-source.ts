import type { IssueStatus } from '@thrustq/shared';
import { IMPORT_MAX_COMMENTS, IMPORT_MAX_ISSUES, type ImportContainer } from '@thrustq/shared/data-import';
import { labelColor } from './import-text.js';
import {
  type SourceClient,
  type SourceComment,
  type SourceData,
  SourceError,
  type SourceIssue,
  type SourceLabel,
} from './source.js';
import { type HttpOptions, isRecord, orNull, records, send, text } from './source-http.js';

// GitHub's REST API with a personal access token. A fine-grained token needs read access to Issues and Metadata of
// the repositories; a classic one the `repo` scope (`public_repo` for public ones). Nothing is written to GitHub.

export const GITHUB_API_URL = 'https://api.github.com';

const PAGE = 100;
/** Repositories listed for the pick: the most recently pushed first. */
const REPOSITORY_PAGES = 10;

/** `owner/name`, as GitHub allows the two: nothing that could name another path of the API. */
const REPOSITORY = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*\/(?!\.\.?$)[A-Za-z0-9_.-]+$/;

const STATES = {
  open: { name: 'Open', suggested: 'todo' },
  completed: { name: 'Closed as completed', suggested: 'done' },
  not_planned: { name: 'Closed as not planned', suggested: 'canceled' },
  duplicate: { name: 'Closed as duplicate', suggested: 'duplicate' },
} satisfies Record<string, { name: string; suggested: IssueStatus }>;

type StateKey = keyof typeof STATES;

const stateOf = (raw: Record<string, unknown>): StateKey => {
  if (raw.state !== 'closed') return 'open';
  return raw.state_reason === 'duplicate' || raw.state_reason === 'not_planned' ? raw.state_reason : 'completed';
};

const day = (value: string): string => value.slice(0, 10);

const numberAt = (url: unknown): number | null => {
  const found = typeof url === 'string' ? /\/(\d+)$/.exec(url) : null;
  return found ? Number(found[1]) : null;
};

/** A parent in another repository has a number that means another issue here. */
function nativeParent(raw: Record<string, unknown>): number | null {
  const number = numberAt(raw.parent_issue_url);
  const here = `${text(raw.repository_url)}/issues/${number}`.toLowerCase();
  return number !== null && text(raw.parent_issue_url).toLowerCase() === here ? number : null;
}

// Space within a line only, as in the command-line importer.
const PART_OF_LINE = /^[^\S\r\n\u2028\u2029]*(?:>[^\S\r\n\u2028\u2029]*)?Part of #(\d+)/im;

const partOf = (body: string): number | null => {
  const found = PART_OF_LINE.exec(body);
  return found ? Number(found[1]) : null;
};

const login = (value: unknown): string => (isRecord(value) ? text(value.login) : '');

export class GithubSource implements SourceClient {
  constructor(
    private readonly token: string,
    private readonly http: HttpOptions,
  ) {}

  async containers(): Promise<ImportContainer[]> {
    const rows = await this.list('/user/repos?sort=pushed', REPOSITORY_PAGES);
    return rows.flatMap((row) => {
      const name = text(row.full_name);
      return REPOSITORY.test(name) && row.has_issues !== false
        ? [{ id: name, name, private: row.private === true }]
        : [];
    });
  }

  async read(repository: string, onRead: (count: number) => Promise<void>): Promise<SourceData> {
    if (!REPOSITORY.test(repository)) throw new SourceError('not_found');
    let count = 0;
    const counted = async (rows: number) => {
      count += rows;
      await onRead(count);
    };
    const base = `/repos/${repository}/issues`;
    const rows = await this.list(
      `${base}?state=all&sort=created&direction=asc`,
      // Pull requests are in the same list, so the pages are not the issues.
      (IMPORT_MAX_ISSUES * 3) / PAGE,
      counted,
    );
    const issueRows = rows.filter((row) => !('pull_request' in row) && typeof row.number === 'number');
    if (issueRows.length > IMPORT_MAX_ISSUES) throw new SourceError('too_large');
    const byNumber = new Map(issueRows.map((row) => [row.number as number, row]));

    const commentRows = await this.list(
      `${base}/comments?sort=created&direction=asc`,
      (IMPORT_MAX_COMMENTS * 3) / PAGE,
      counted,
    );
    const comments = new Map<number, SourceComment[]>();
    let kept = 0;
    for (const row of commentRows) {
      const number = numberAt(row.issue_url);
      if (number === null || !byNumber.has(number) || typeof row.id !== 'number') continue;
      if (++kept > IMPORT_MAX_COMMENTS) throw new SourceError('too_large');
      const list = comments.get(number) ?? [];
      list.push({
        externalId: String(row.id),
        author: `@${login(row.user) || 'ghost'}`,
        createdAt: text(row.created_at),
        url: text(row.html_url),
        body: text(row.body),
        parentExternalId: null,
      });
      comments.set(number, list);
    }

    const labels = new Map<string, SourceLabel>();
    const people = new Set<string>();
    const states = new Set<StateKey>();
    const issues = [...byNumber]
      .sort(([a], [b]) => a - b)
      .map(([number, raw]): SourceIssue => {
        const body = text(raw.body);
        const assignees = records(raw.assignees).map(login).filter(Boolean);
        const stateKey = stateOf(raw);
        states.add(stateKey);
        if (assignees[0]) people.add(assignees[0]);
        const labelKeys = records(raw.labels).flatMap((entry) => {
          const name = text(entry.name);
          if (name === '') return [];
          const key = name.toLowerCase();
          if (!labels.has(key)) labels.set(key, { key, name, color: labelColor(text(entry.color)) });
          return [key];
        });
        const facts = [`Opened ${day(text(raw.created_at))} by @${login(raw.user) || 'ghost'}`];
        const closed = orNull(raw.closed_at);
        if (closed) {
          const how =
            stateKey === 'not_planned' ? ' as not planned' : stateKey === 'duplicate' ? ' as a duplicate' : '';
          facts.push(`Closed ${day(closed)}${how}`);
        }
        if (assignees.length > 0) facts.push(`Assignees: ${assignees.map((name) => `@${name}`).join(', ')}`);
        const parent = nativeParent(raw) ?? partOf(body);
        const parentRow = parent === null || parent === number ? undefined : byNumber.get(parent);
        return {
          externalId: String(raw.id),
          ref: `#${number}`,
          url: text(raw.html_url),
          title: text(raw.title),
          body,
          facts,
          createdAt: text(raw.created_at),
          stateKey,
          labelKeys: [...new Set(labelKeys)],
          assigneeKey: assignees[0] ?? null,
          priority: null,
          estimate: null,
          dueDate: null,
          parentExternalId: parentRow ? String(parentRow.id) : null,
          comments: comments.get(number) ?? [],
        };
      });

    return {
      states: (Object.keys(STATES) as StateKey[])
        .filter((key) => states.has(key))
        .map((key) => ({ key, ...STATES[key] })),
      labels: [...labels.values()].sort((a, b) => a.key.localeCompare(b.key)),
      people: [...people].sort((a, b) => a.localeCompare(b)).map((name) => ({ key: name, name })),
      issues,
      relations: [],
      pullRequests: rows.length - issueRows.length,
    };
  }

  /** The items of every page of a list, up to `maxPages`; a longer list is too large to import. */
  private async list(
    path: string,
    maxPages: number,
    onPage?: (rows: number) => Promise<void>,
  ): Promise<Record<string, unknown>[]> {
    const all: Record<string, unknown>[] = [];
    let url: string | null = `${GITHUB_API_URL}${path}${path.includes('?') ? '&' : '?'}per_page=${PAGE}`;
    for (let page = 1; url !== null; page++) {
      const { response, body }: { response: Response; body: unknown } = await send(
        url,
        {
          headers: {
            Authorization: `Bearer ${this.token}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'thrustq-import',
          },
        },
        this.http,
        // A secondary limit is a `403` that may carry no rate limit header, only this message.
        (answer) => isRecord(answer) && /rate limit/i.test(text(answer.message)),
      );
      if (response.status === 401) throw new SourceError('token_rejected');
      if (response.status === 403) throw new SourceError('no_access');
      if (response.status === 404 || response.status === 410) throw new SourceError('not_found');
      if (!response.ok || !Array.isArray(body)) throw new SourceError('source_unavailable');
      const rows = records(body);
      all.push(...rows);
      await onPage?.(rows.length);
      url = nextPage(response.headers.get('link'));
      if (url !== null && page >= maxPages) {
        // The repositories to pick from are cut at the most recent ones; a repository's own lists are not cut.
        if (path.startsWith('/user/')) break;
        throw new SourceError('too_large');
      }
    }
    return all;
  }
}

/** The `rel="next"` of a `Link` header, only on GitHub's own address: the token is sent to it. */
function nextPage(link: string | null): string | null {
  const next = link?.split(',').find((part) => part.includes('rel="next"'));
  const url = next ? /<([^>]+)>/.exec(next)?.[1] : undefined;
  return url?.startsWith(`${GITHUB_API_URL}/`) ? url : null;
}
