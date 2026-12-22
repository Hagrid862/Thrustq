import { PreflightError, type Unreadable } from '../../import-core/src/index.ts';

// Reads a Jira Cloud site through its REST API v3 (https://<site>.atlassian.net/rest/api/3) with the email and an API
// token of a person. Both are held here and nowhere else, go only into the `Authorization` header, and are scrubbed from
// every message this module makes. Nothing is written to Jira. The answers are turned into the plain shapes below, so
// the rest of the importer never sees the REST shapes. Descriptions and comments stay ADF (the importer converts them
// with the core's `adfToMarkdown`).

export interface JiraProject {
  readonly key: string;
  readonly name: string;
}

export interface JiraComment {
  readonly id: string;
  /** The ADF document as Jira sent it (or whatever it sent). */
  readonly body: unknown;
  readonly createdAt: string;
  readonly url: string;
  /** The display name of the author: a person, or an app; `unknown` if Jira gave none. */
  readonly author: string;
  /** Not everyone who sees the issue in Jira sees it: it is for a role or a group, or is an internal note. */
  readonly restricted: boolean;
}

export interface JiraIssue {
  /** `PLAT-123`: the project key and the number. */
  readonly key: string;
  readonly url: string;
  readonly summary: string;
  /** The ADF document of the description as Jira sent it, or null. */
  readonly description: unknown;
  readonly createdAt: string;
  readonly resolvedAt: string | null;
  readonly dueDate: string | null;
  /** `subtask` is true for the issue types that are a sub-task of another issue. */
  readonly issueType: { readonly name: string; readonly subtask: boolean };
  readonly project: JiraProject;
  /** `category` is the key of the status category: `new` (To Do), `indeterminate` (In Progress), `done`, `undefined`. */
  readonly status: { readonly name: string; readonly category: string };
  /** The name of the resolution (`Done`, `Won't Do`, `Duplicate`…), or null while the issue is unresolved. */
  readonly resolution: string | null;
  /** The name of the priority (`Highest`…`Lowest`, or a name of the site's own), or null. */
  readonly priority: string | null;
  readonly labels: readonly string[];
  readonly assignee: string | null;
  readonly reporter: string | null;
  /** The `parent` field: the epic of a story, or the parent of a sub-task. */
  readonly parent: { readonly key: string; readonly type: string } | null;
  /** The key of the epic in the older "Epic Link" field of company-managed projects, or null. */
  readonly epicLink: string | null;
  readonly sprints: readonly { readonly name: string; readonly state: string }[];
  readonly storyPoints: number | null;
  /** The links to other issues as this issue reads them: `{ phrase: 'blocks', key: 'PLAT-4' }`. */
  readonly links: readonly { readonly phrase: string; readonly key: string }[];
  readonly attachments: number;
  /** Oldest first. */
  readonly comments: readonly JiraComment[];
}

export interface JiraData {
  readonly site: { readonly baseUrl: string; readonly host: string; readonly name: string };
  /** Every project the account can see. */
  readonly projects: readonly JiraProject[];
  /** Oldest first. */
  readonly issues: readonly JiraIssue[];
  /** Issues that could not be read in full, and are left out. */
  readonly unreadable: readonly Unreadable[];
}

/** What to read: some projects (their keys), a JQL query of the person's own, or (both null) every project they see. */
export interface JiraScope {
  readonly projects: readonly string[] | null;
  readonly jql: string | null;
}

/** A failure of the Jira API, with what its answer says. Never carries a header, the email or the token. */
export class JiraError extends Error {
  /** The HTTP status, or 0 when there was no answer. */
  readonly status: number;
  constructor(status: number, message: string) {
    super(status === 0 ? `Jira: ${message}` : `Jira ${status}: ${message}`);
    this.name = 'JiraError';
    this.status = status;
  }
}

/**
 * The address of the Jira site: `https://<site>.atlassian.net`, https, except for this machine (the fake server of the
 * tests and the local stack). Only the origin counts: a path or query is refused, because the credentials go to it.
 */
export function parseJiraUrl(value: string | undefined): string {
  if (value === undefined || value === '') {
    throw new Error('JIRA_URL is not set: the address of your Jira Cloud site, such as https://acme.atlassian.net');
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('JIRA_URL is not an address (use the form https://acme.atlassian.net)');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new Error('JIRA_URL must be https (http is accepted only for localhost): the email and token are sent to it');
  }
  if ((url.pathname !== '/' && url.pathname !== '') || url.search !== '' || url.hash !== '' || url.username !== '') {
    throw new Error('JIRA_URL must be the address of the site only, such as https://acme.atlassian.net');
  }
  return url.origin;
}

/** The email of the Atlassian account. It is the user name of Basic authentication, so it has no colon. */
export function checkJiraEmail(email: string | undefined): string {
  if (!email) throw new Error('JIRA_EMAIL is not set: the email of the Atlassian account the API token belongs to');
  if (!/^[^\s:@]+@[^\s:@]+$/.test(email)) throw new Error('JIRA_EMAIL does not look like an email address');
  return email;
}

/** An API token of Atlassian (id.atlassian.com → Security → API tokens): one word, nothing else is assumed about it. */
export function checkJiraToken(token: string | undefined): string {
  if (!token)
    throw new Error('JIRA_API_TOKEN is not set: make an API token for your Atlassian account (see the guide)');
  if (!/^[\x21-\x7e]{8,512}$/.test(token))
    throw new Error('JIRA_API_TOKEN does not look like an Atlassian API token (one word, no spaces)');
  return token;
}

export interface JiraClientOptions {
  readonly baseUrl: string;
  readonly email: string;
  readonly apiToken: string;
  readonly fetch?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

const MAX_ATTEMPTS = 6;

export class JiraClient {
  private readonly baseUrl: string;
  private readonly email: string;
  private readonly apiToken: string;
  private readonly authorization: string;
  private readonly doFetch: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;

  constructor(options: JiraClientOptions) {
    this.baseUrl = options.baseUrl;
    this.email = options.email;
    this.apiToken = options.apiToken;
    this.authorization = `Basic ${Buffer.from(`${options.email}:${options.apiToken}`).toString('base64')}`;
    this.doFetch = options.fetch ?? fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = options.now ?? Date.now;
  }

  /** The text without the token, the email or the encoded pair, for any message that may be printed. */
  scrub(text: string): string {
    return [this.authorization.slice('Basic '.length), this.apiToken, this.email].reduce(
      (clean, secret, index) => clean.split(secret).join(['…', 'jira-token…', 'jira-email…'][index] ?? '…'),
      text,
    );
  }

  get<T>(path: string): Promise<T> {
    return this.request<T>('GET', path, undefined);
  }

  /** `POST` is used for reading too: the search takes its query in the body. */
  post<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>('POST', path, body);
  }

  /**
   * One request. A rate limit (HTTP 429) waits for `Retry-After` (or the `X-RateLimit-Reset` time) and tries again, a
   * network error or a `5xx` is retried with a growing wait, and any other error stops the import.
   */
  private async request<T>(method: 'GET' | 'POST', path: string, body: unknown): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      let response: Response;
      let raw: string;
      try {
        response = await this.doFetch(`${this.baseUrl}${path}`, {
          method,
          headers: {
            Authorization: this.authorization,
            Accept: 'application/json',
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(60_000),
        });
        // The connection can also break while the answer comes.
        raw = await response.text();
      } catch (error) {
        if (attempt >= MAX_ATTEMPTS) {
          const what = error instanceof Error ? error.name : 'failed';
          throw new JiraError(0, this.scrub(`${method} ${route(path)}: ${what}`));
        }
        await this.sleep(backoff(attempt));
        continue;
      }
      if (response.ok) {
        const answer = parseJson(raw);
        if (answer !== null) return answer as T;
        throw new JiraError(response.status, `${route(path)}: the answer is not JSON (is JIRA_URL a Jira Cloud site?)`);
      }
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt >= MAX_ATTEMPTS) {
        throw new JiraError(response.status, this.scrub(`${route(path)}: ${failureMessage(response, raw)}`));
      }
      await this.sleep(response.status === 429 ? this.rateLimitWait(response) : backoff(attempt));
    }
  }

  /** `Retry-After` (seconds), else when `X-RateLimit-Reset` (an ISO time) says the window is over. */
  private rateLimitWait(response: Response): number {
    const seconds = Number(response.headers.get('retry-after'));
    if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds, 300) * 1000 + 250;
    const reset = Date.parse(response.headers.get('x-ratelimit-reset') ?? '');
    if (Number.isFinite(reset)) return Math.min(Math.max(reset - this.now(), 1000), 300_000) + 250;
    return 10_000;
  }
}

/** The route without its query: the query holds a JQL the person wrote, which is not for the error message. */
const route = (path: string): string => path.split('?')[0] ?? path;

/** 1 s, 2 s, 4 s… and no more than 30 s. */
const backoff = (attempt: number): number => Math.min(30_000, 1000 * 2 ** (attempt - 1));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const orNull = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : []);

function parseJson(raw: string): unknown {
  try {
    const body: unknown = JSON.parse(raw);
    return isRecord(body) || Array.isArray(body) ? body : null;
  } catch {
    // An answer that is not JSON (a login page, a proxy's page): the status says enough.
    return null;
  }
}

/** What Jira's error body says (`errorMessages` and `errors`), else the status text. */
function failureMessage(response: Response, raw: string): string {
  const body = parseJson(raw);
  if (isRecord(body)) {
    const messages = Array.isArray(body.errorMessages)
      ? body.errorMessages.map(text).filter((entry) => entry !== '')
      : [];
    const fields = isRecord(body.errors)
      ? Object.values(body.errors)
          .map(text)
          .filter((entry) => entry !== '')
      : [];
    const found = messages[0] ?? fields[0] ?? orNull(body.message);
    if (found !== null && found !== undefined) return found;
  }
  if (response.status === 401) return 'the email or the API token was refused';
  return response.statusText || 'failed';
}

/** Jira writes `2026-11-02T09:15:21.482+0100` (no colon in the offset); `Date` wants one. */
export function jiraTime(value: string): number {
  const parsed = Date.parse(value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isFinite(parsed) ? parsed : 0;
}

// Jira Software keeps these in custom fields whose ids differ from site to site; `GET /field` says which is which.
const SPRINT = 'com.pyxis.greenhopper.jira:gh-sprint';
const EPIC_LINK = 'com.pyxis.greenhopper.jira:gh-epic-link';

export interface CustomFields {
  readonly sprint: string | null;
  readonly epicLink: string | null;
  readonly storyPoints: string | null;
}

/** The ids of the sprint, epic link and story point fields of the site, from the answer of `GET /rest/api/3/field`. */
export function discoverFields(answer: unknown): CustomFields {
  const fields = Array.isArray(answer) ? answer.filter(isRecord) : [];
  const custom = (field: Record<string, unknown>): string => text(isRecord(field.schema) ? field.schema.custom : '');
  const id = (field: Record<string, unknown> | undefined): string | null => (field ? orNull(field.id) : null);
  const points = (field: Record<string, unknown>): boolean =>
    /^story points?( estimate)?$/i.test(text(field.name).trim()) &&
    (isRecord(field.schema) ? text(field.schema.type) : '') === 'number';
  return {
    sprint: id(fields.find((field) => custom(field) === SPRINT)),
    epicLink: id(fields.find((field) => custom(field) === EPIC_LINK)),
    storyPoints: id(fields.find(points)),
  };
}

const BASE_FIELDS = [
  'summary',
  'description',
  'created',
  'resolutiondate',
  'duedate',
  'issuetype',
  'project',
  'status',
  'resolution',
  'priority',
  'labels',
  'assignee',
  'reporter',
  'parent',
  'issuelinks',
  'attachment',
  'comment',
];
const ISSUES_PAGE = 50;
const COMMENTS_PAGE = 100;
const PROJECTS_PAGE = 50;

// A name is one line: it goes into the first line of a comment, which is how a comment is found again.
const person = (value: unknown): string | null => {
  const name = isRecord(value) ? orNull(value.displayName) : null;
  return name === null ? null : orNull(name.replace(/\s+/g, ' ').trim());
};

function toComment(raw: Record<string, unknown>, baseUrl: string, issueKey: string): JiraComment | null {
  const id = typeof raw.id === 'number' ? String(raw.id) : orNull(raw.id);
  if (id === null) return null;
  return {
    id,
    body: raw.body ?? null,
    createdAt: text(raw.created),
    url: `${baseUrl}/browse/${issueKey}?focusedCommentId=${id}`,
    author: person(raw.author) ?? 'unknown',
    // `visibility` names the role or group; `jsdPublic: false` is an internal note of Jira Service Management.
    restricted: isRecord(raw.visibility) || raw.jsdPublic === false,
  };
}

const sortComments = (comments: JiraComment[]): JiraComment[] =>
  comments.sort(
    (a, b) => jiraTime(a.createdAt) - jiraTime(b.createdAt) || a.id.localeCompare(b.id, 'en', { numeric: true }),
  );

/** The links of an issue as it reads them: the `outwardIssue` entries use the outward phrase, the others the inward one. */
function toLinks(value: unknown): JiraIssue['links'] {
  const links: { phrase: string; key: string }[] = [];
  for (const raw of list(value)) {
    const type = isRecord(raw.type) ? raw.type : {};
    for (const [side, phrase] of [
      ['outwardIssue', text(type.outward)],
      ['inwardIssue', text(type.inward)],
    ] as const) {
      const other = isRecord(raw[side]) ? orNull((raw[side] as Record<string, unknown>).key) : null;
      if (other !== null)
        links.push({ phrase: phrase === '' ? text(type.name) || 'is linked to' : phrase, key: other });
    }
  }
  return links;
}

/** The parent of a sub-task as the search answers it: the link Thrustq would keep (`parentKeyOf`). */
function subtaskParent(raw: Record<string, unknown>): string | null {
  const f = isRecord(raw.fields) ? raw.fields : {};
  const subtask = isRecord(f.issuetype) && f.issuetype.subtask === true;
  return subtask && isRecord(f.parent) ? orNull(f.parent.key) : null;
}

function toIssue(
  raw: Record<string, unknown>,
  fields: CustomFields,
  baseUrl: string,
  comments: JiraComment[],
): JiraIssue | null {
  const key = orNull(raw.key);
  const f = isRecord(raw.fields) ? raw.fields : {};
  if (key === null) return null;
  const type = isRecord(f.issuetype) ? f.issuetype : {};
  const project = isRecord(f.project) ? f.project : {};
  const status = isRecord(f.status) ? f.status : {};
  const category = isRecord(status.statusCategory) ? text(status.statusCategory.key) : '';
  const parent = isRecord(f.parent) ? f.parent : null;
  const parentFields = parent && isRecord(parent.fields) ? parent.fields : {};
  const parentType = isRecord(parentFields.issuetype) ? text(parentFields.issuetype.name) : '';
  const parentKey = parent ? orNull(parent.key) : null;
  const sprints = fields.sprint === null ? [] : list(f[fields.sprint]);
  const points = fields.storyPoints === null ? null : f[fields.storyPoints];
  const epic = fields.epicLink === null ? null : f[fields.epicLink];
  return {
    key,
    url: `${baseUrl}/browse/${key}`,
    summary: text(f.summary),
    description: f.description ?? null,
    createdAt: text(f.created),
    resolvedAt: orNull(f.resolutiondate),
    dueDate: orNull(f.duedate),
    issueType: { name: text(type.name), subtask: type.subtask === true },
    project: { key: text(project.key), name: text(project.name) },
    status: { name: text(status.name), category },
    resolution: isRecord(f.resolution) ? orNull(f.resolution.name) : null,
    priority: isRecord(f.priority) ? orNull(f.priority.name) : null,
    labels: (Array.isArray(f.labels) ? f.labels : [])
      .filter((label): label is string => typeof label === 'string' && label.trim() !== '')
      .map((label) => label.trim()),
    assignee: person(f.assignee),
    reporter: person(f.reporter),
    parent: parentKey === null ? null : { key: parentKey, type: parentType },
    epicLink: typeof epic === 'string' && epic !== '' ? epic : null,
    sprints: sprints
      .map((sprint) => ({ name: text(sprint.name), state: text(sprint.state) }))
      .filter((sprint) => sprint.name !== ''),
    storyPoints: typeof points === 'number' ? points : null,
    links: toLinks(f.issuelinks),
    attachments: Array.isArray(f.attachment) ? f.attachment.length : 0,
    comments,
  };
}

/** Every project the account can see, read page by page with `startAt`. */
async function readProjects(client: JiraClient): Promise<JiraProject[]> {
  const projects: JiraProject[] = [];
  for (;;) {
    const page = await client.get<Record<string, unknown>>(
      `/rest/api/3/project/search?startAt=${projects.length}&maxResults=${PROJECTS_PAGE}`,
    );
    const values = list(page.values);
    for (const value of values) {
      const key = orNull(value.key);
      if (key !== null) projects.push({ key, name: text(value.name) });
    }
    if (page.isLast === true || values.length === 0) return projects;
  }
}

/**
 * The comments of an issue: those of the search when it brought all of them, else every one from `GET
 * /issue/{key}/comment`, from the first. Nothing says the search's page starts at the first comment, or that its order is
 * that endpoint's, so what it brought is then not continued.
 */
async function readComments(
  client: JiraClient,
  baseUrl: string,
  key: string,
  first: Record<string, unknown>,
): Promise<JiraComment[]> {
  let raw = list(first.comments);
  const startAt = typeof first.startAt === 'number' ? first.startAt : 0;
  if (startAt !== 0 || (typeof first.total === 'number' && raw.length < first.total)) {
    let total = typeof first.total === 'number' ? first.total : Number.POSITIVE_INFINITY;
    raw = [];
    while (raw.length < total) {
      const page = await client.get<Record<string, unknown>>(
        `/rest/api/3/issue/${encodeURIComponent(key)}/comment?startAt=${raw.length}&maxResults=${COMMENTS_PAGE}&orderBy=created`,
      );
      const more = list(page.comments);
      if (more.length === 0) break;
      raw.push(...more);
      total = typeof page.total === 'number' ? page.total : total;
    }
  }
  // By id: a comment deleted while the pages are read moves the ones after it, and a page can give one twice.
  const byId = new Map<string, JiraComment>();
  for (const entry of raw) {
    const comment = toComment(entry, baseUrl, key);
    if (comment) byId.set(comment.id, comment);
  }
  return sortComments([...byId.values()]);
}

const issueNumber = (key: string): number => Number(/-(\d+)$/.exec(key)?.[1] ?? 0);

/**
 * The site and what the account can see, then the issues of the scope: the issues of some projects, of a JQL query, or
 * of every project (the search of Jira refuses a query with no limit, so "all" is the list of the projects). Only reads.
 */
export async function readJira(client: JiraClient, baseUrl: string, scope: JiraScope): Promise<JiraData> {
  // The person first: a wrong email or token is told here, before anything else is asked.
  await client.get('/rest/api/3/myself');
  const info = await client.get<Record<string, unknown>>('/rest/api/3/serverInfo');
  if (text(info.deploymentType) !== 'Cloud') {
    throw new PreflightError([
      `${baseUrl} is not a Jira Cloud site (its deployment type is "${text(info.deploymentType) || 'unknown'}"): this importer reads REST API v3 of Jira Cloud only`,
    ]);
  }
  const siteUrl = parseJiraUrl(orNull(info.baseUrl) ?? baseUrl);
  const site = { baseUrl: siteUrl, host: new URL(siteUrl).host, name: text(info.serverTitle) || new URL(siteUrl).host };
  const fields = discoverFields(await client.get('/rest/api/3/field'));
  const projects = await readProjects(client);

  let jql: string;
  if (scope.jql !== null) {
    jql = scope.jql;
  } else {
    const wanted = scope.projects === null ? null : scope.projects.map((key) => key.toUpperCase());
    if (wanted !== null) {
      const missing = wanted.filter((key) => !projects.some((project) => project.key.toUpperCase() === key));
      if (missing.length > 0) {
        throw new PreflightError([
          `no Jira project with the key ${missing.join(', ')} (projects the account can see: ${projects.map((project) => project.key).join(', ') || 'none'})`,
        ]);
      }
    }
    const keys = projects
      .map((project) => project.key)
      .filter((key) => wanted === null || wanted.includes(key.toUpperCase()));
    if (keys.length === 0) throw new PreflightError(['the account sees no Jira project: there is nothing to import']);
    jql = `project in (${keys.map((key) => `"${key}"`).join(', ')}) ORDER BY created ASC`;
  }

  const requested = [
    ...BASE_FIELDS,
    ...[fields.sprint, fields.epicLink, fields.storyPoints].filter((id) => id !== null),
  ];
  const issues: JiraIssue[] = [];
  const unreadable: Unreadable[] = [];
  const seen = new Set<string>();
  let token: string | null = null;
  const tokens = new Set<string>();
  do {
    const page: Record<string, unknown> = await client.post('/rest/api/3/search/jql', {
      jql,
      fields: requested,
      maxResults: ISSUES_PAGE,
      ...(token === null ? {} : { nextPageToken: token }),
    });
    for (const raw of list(page.issues)) {
      const key = orNull(raw.key);
      if (key === null) {
        const id = text(raw.id) || 'unknown';
        const parentRef = subtaskParent(raw);
        unreadable.push({ ref: `an issue with no key (id ${id})`, message: 'Jira gave no key', parentRef });
        continue;
      }
      if (seen.has(key)) continue;
      seen.add(key);
      const embedded = isRecord(raw.fields) && isRecord(raw.fields.comment) ? raw.fields.comment : {};
      try {
        const comments = await readComments(client, site.baseUrl, key, embedded);
        const issue = toIssue(raw, fields, site.baseUrl, comments);
        if (issue) issues.push(issue);
      } catch (error) {
        // A refused token or a rate limit that did not end says nothing about this issue.
        if (!(error instanceof JiraError) || error.status === 401 || error.status === 429) throw error;
        unreadable.push({ ref: key, message: error.message, parentRef: subtaskParent(raw) });
      }
    }
    const next = orNull(page.nextPageToken);
    // A token that comes back could only repeat a page: stop there.
    token = page.isLast === true || next === null || tokens.has(next) ? null : next;
    if (token !== null) tokens.add(token);
  } while (token !== null);

  issues.sort(
    (a, b) =>
      jiraTime(a.createdAt) - jiraTime(b.createdAt) ||
      issueNumber(a.key) - issueNumber(b.key) ||
      a.key.localeCompare(b.key),
  );
  return { site, projects, issues, unreadable };
}
