import { PreflightError, type Unreadable } from '../../import-core/src/index.ts';

// Reads a Linear workspace through its GraphQL API (https://api.linear.app/graphql) with a personal API key. The key is
// held here and nowhere else, goes only into the `Authorization` header, and is scrubbed from every message this module
// makes. Nothing is written to Linear. The answers are turned into the plain shapes below, so the rest of the importer
// never sees GraphQL.

export const LINEAR_API_URL = 'https://api.linear.app/graphql';

/** A relation as this issue reads it. `similar` is Linear's suggestion type for issues it finds alike. */
export type RelationType = 'blocks' | 'blocked_by' | 'related' | 'duplicate_of' | 'duplicated_by' | 'similar';

export interface LinearRelation {
  readonly type: RelationType;
  /** The identifier of the other issue (`ENG-7`). */
  readonly identifier: string;
}

export interface LinearLabel {
  readonly name: string;
  readonly color: string;
  /** The name of the label group the label is in (Linear nests labels one level), or null. */
  readonly group: string | null;
}

export interface LinearComment {
  readonly id: string;
  readonly body: string;
  readonly createdAt: string;
  readonly url: string;
  /** The name of the author: a person, a bot, or an external user (Slack, Intercom); `unknown` if Linear gave none. */
  readonly author: string;
  /** The id of the comment this one answers: Linear keeps replies in threads, Thrustq has a flat list. */
  readonly parentId: string | null;
}

export interface LinearIssue {
  readonly id: string;
  /** `ENG-123`: the team key and the number. */
  readonly identifier: string;
  readonly title: string;
  readonly description: string;
  readonly url: string;
  readonly createdAt: string;
  readonly completedAt: string | null;
  readonly canceledAt: string | null;
  readonly archivedAt: string | null;
  readonly dueDate: string | null;
  /** 0 none, 1 urgent, 2 high, 3 medium, 4 low. */
  readonly priority: number;
  readonly estimate: number | null;
  /** `type` is one of triage, backlog, unstarted, started, completed, canceled. */
  readonly state: { readonly name: string; readonly type: string };
  /** `private`: only the members of the team see its issues in Linear. */
  readonly team: { readonly key: string; readonly name: string; readonly private: boolean };
  readonly project: string | null;
  readonly cycle: {
    readonly number: number;
    readonly name: string | null;
    readonly startsAt: string | null;
    readonly endsAt: string | null;
  } | null;
  readonly assignee: string | null;
  readonly creator: string | null;
  /** The identifier of the parent issue, or null. */
  readonly parentIdentifier: string | null;
  readonly labels: readonly LinearLabel[];
  readonly relations: readonly LinearRelation[];
  /** Oldest first. */
  readonly comments: readonly LinearComment[];
}

export interface LinearData {
  readonly organization: { readonly name: string; readonly urlKey: string };
  readonly teams: readonly { readonly key: string; readonly name: string }[];
  /** Oldest first. */
  readonly issues: readonly LinearIssue[];
  /** Issues that could not be read in full, and are left out. */
  readonly unreadable: readonly Unreadable[];
  /** How many issues are in the trash, and are left out. */
  readonly trashed: number;
  /** Where the issues in the trash were: they are not imported, but their sub-issues are placed by them. */
  readonly trashedPlaces?: readonly PlacedIssue[];
  /**
   * Where parents that are not in the list are (a team that was not asked for), read by `withOutsidePlaces`: their
   * sub-issues are placed by them.
   */
  readonly outsidePlaces?: readonly PlacedIssue[];
  /** The name of every project that has an issue Linear listed: in the trash and unreadable ones too. */
  readonly projects: readonly string[];
}

/** What says which Thrustq project an issue goes to. */
export type PlacedIssue = Pick<LinearIssue, 'identifier' | 'parentIdentifier' | 'project'> & {
  readonly team: Pick<LinearIssue['team'], 'key' | 'name'>;
  /** A field of it could not be read, so a missing project or parent here may be one it has. */
  readonly partlyRead?: boolean;
};

/** A failure of the Linear API, with what its answer says. Never carries a header or the key. */
export class LinearError extends Error {
  /** The HTTP status, or 0 when there was no answer. */
  readonly status: number;
  /** A refused key or a rate limit that did not end: it says nothing about the one issue that was asked for. */
  readonly fatal: boolean;
  constructor(status: number, message: string, fatal = status === 401 || status === 403) {
    super(status === 0 ? `Linear: ${message}` : `Linear ${status}: ${message}`);
    this.name = 'LinearError';
    this.status = status;
    this.fatal = fatal;
  }
}

/** An error of a GraphQL answer: what it says, and which field of the answer it is about. */
export interface GraphQLProblem {
  readonly message: string;
  readonly path: readonly (string | number)[];
}

export interface GraphQLAnswer<T> {
  /** Null when a field that may not be null could not be read: GraphQL then has nothing to put the rest in. */
  readonly data: T | null;
  /** Fields that could not be read, after a few tries: `data` has null or nothing there. */
  readonly problems: readonly GraphQLProblem[];
}

const describeProblem = ({ message, path }: GraphQLProblem): string =>
  path.length === 0 ? message : `${message} (at ${path.join('.')})`;

/** The address of the Linear API: https, except for this machine (the fake server of the tests and the local stack). */
export function parseLinearUrl(value: string | undefined): string {
  if (value === undefined || value === '') return LINEAR_API_URL;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('LINEAR_API_URL is not an address (leave it unset for Linear itself)');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new Error('LINEAR_API_URL must be https (http is accepted only for localhost): the key is sent to it');
  }
  return url.toString();
}

/** A personal API key of Linear starts with `lin_api_` (Settings → Account → Security & access → Personal API keys). */
export function checkLinearKey(key: string | undefined): string {
  if (!key) throw new Error('LINEAR_API_KEY is not set: make a personal API key in Linear (see the guide)');
  if (!/^lin_api_[A-Za-z0-9]{20,}$/.test(key))
    throw new Error('LINEAR_API_KEY does not look like a personal API key of Linear (lin_api_…)');
  return key;
}

export interface LinearClientOptions {
  readonly url: string;
  readonly apiKey: string;
  readonly fetch?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

const MAX_ATTEMPTS = 6;
/** A GraphQL error in an answer is often for a moment only; one that stays is not waited for long. */
const PARTIAL_ATTEMPTS = 3;

export class LinearClient {
  private readonly url: string;
  private readonly apiKey: string;
  private readonly doFetch: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;

  constructor(options: LinearClientOptions) {
    this.url = options.url;
    this.apiKey = options.apiKey;
    this.doFetch = options.fetch ?? fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = options.now ?? Date.now;
  }

  /** The text without the key, for any message that may be printed. */
  scrub(text: string): string {
    return text.split(this.apiKey).join('lin_api_…');
  }

  /** One GraphQL request whose every field must be there. */
  async query<T>(operationName: string, query: string, variables: Record<string, unknown>): Promise<T> {
    const { data, problems } = await this.request<T>(operationName, query, variables);
    const first = problems[0];
    if (first) throw new LinearError(200, `${operationName}: ${describeProblem(first)}`);
    // With no errors, `request` answers only with data.
    return data as T;
  }

  /**
   * One GraphQL request. A rate limit (HTTP 429, or Linear's `RATELIMITED` error, which comes with HTTP 400) waits and
   * tries again, and a network error or a `5xx` is retried with a growing wait. A `200` with errors is tried a few times;
   * what it has then is answered with the errors, and an answer with no data, like any other error, is thrown.
   */
  async request<T>(
    operationName: string,
    query: string,
    variables: Record<string, unknown>,
  ): Promise<GraphQLAnswer<T>> {
    for (let attempt = 1; ; attempt++) {
      let response: Response;
      let raw: string;
      try {
        response = await this.doFetch(this.url, {
          method: 'POST',
          // A personal API key goes in the header as it is, without `Bearer` (OAuth tokens use `Bearer`).
          headers: { Authorization: this.apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ operationName, query, variables }),
          signal: AbortSignal.timeout(60_000),
        });
        // The connection can also break while the answer comes.
        raw = await response.text();
      } catch (error) {
        if (attempt >= MAX_ATTEMPTS) {
          const what = error instanceof Error ? error.name : 'failed';
          throw new LinearError(0, this.scrub(`${operationName}: ${what}`));
        }
        await this.sleep(backoff(attempt));
        continue;
      }
      const body = parseJson(raw);
      const errors = Array.isArray(body?.errors) ? body.errors.filter(isRecord) : [];
      const limited = response.status === 429 || errors.some((entry) => errorCode(entry) === 'RATELIMITED');
      const refused = errors.some((entry) => errorCode(entry) === 'AUTHENTICATION_ERROR');
      const partial = response.ok && errors.length > 0 && !limited && !refused;
      if (partial && attempt < PARTIAL_ATTEMPTS) {
        await this.sleep(backoff(attempt));
        continue;
      }
      const problems = errors.map((entry) => ({
        message: this.scrub(text(entry.message) || 'failed'),
        path: (Array.isArray(entry.path) ? entry.path : []).filter(
          (part): part is string | number => typeof part === 'string' || typeof part === 'number',
        ),
      }));
      // `data: null` with a path for every error is one field of an answer, not a refusal of the request.
      const nulled = body?.data === null && problems.length > 0 && problems.every((problem) => problem.path.length > 0);
      if (response.ok && !limited && !refused && (nulled || isRecord(body?.data)))
        return { data: body?.data as T | null, problems };
      const retryable = limited || response.status >= 500;
      if (!retryable || attempt >= MAX_ATTEMPTS) {
        const first = problems[0];
        const message = first ? describeProblem(first) : response.statusText || 'failed';
        const fatal = limited || refused || response.status === 401 || response.status === 403;
        throw new LinearError(response.status, this.scrub(`${operationName}: ${message}`), fatal);
      }
      await this.sleep(limited ? this.rateLimitWait(response) : backoff(attempt));
    }
  }

  /** `Retry-After` (seconds), else when `X-RateLimit-Requests-Reset` (epoch milliseconds) says the window is over. */
  private rateLimitWait(response: Response): number {
    const seconds = Number(response.headers.get('retry-after'));
    if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds, 300) * 1000 + 250;
    const reset = Number(response.headers.get('x-ratelimit-requests-reset'));
    if (Number.isFinite(reset) && reset > 0) return Math.min(Math.max(reset - this.now(), 1000), 300_000) + 250;
    return 10_000;
  }
}

/** 1 s, 2 s, 4 s… and no more than 30 s. */
const backoff = (attempt: number): number => Math.min(30_000, 1000 * 2 ** (attempt - 1));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const orNull = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : []);

function errorCode(error: Record<string, unknown>): string {
  const extensions = isRecord(error.extensions) ? error.extensions : {};
  return text(extensions.code);
}

function parseJson(raw: string): Record<string, unknown> | null {
  try {
    const body: unknown = JSON.parse(raw);
    return isRecord(body) ? body : null;
  } catch {
    // An answer that is not JSON (a proxy's page): the status says enough.
    return null;
  }
}

// Pages are small on purpose: Linear limits the cost of one query (10,000 points, and a connection costs its `first`
// times what it holds), and an issue with its comments, labels and relations is not cheap. A connection that has more
// than fits in a page is read to the end by `ISSUE_MORE` below.
const ISSUES_PAGE = 20;
const COMMENTS_FIRST = 25;
const SMALL_FIRST = 20;
const MORE_PAGE = 50;

const PAGE_INFO = 'pageInfo { hasNextPage endCursor }';
const PERSON = 'name displayName';
const COMMENT_FIELDS = `id body createdAt url parent { id } user { ${PERSON} } botActor { name } externalUser { name }`;
const LABEL_FIELDS = 'name color parent { name }';
const RELATION_FIELDS = 'type issue { identifier } relatedIssue { identifier }';

const CONNECTIONS = {
  comments: COMMENT_FIELDS,
  labels: LABEL_FIELDS,
  relations: RELATION_FIELDS,
  inverseRelations: RELATION_FIELDS,
} as const;
type Connection = keyof typeof CONNECTIONS;

const WORKSPACE = `query Workspace($after: String) {
  organization { name urlKey }
  teams(first: 100, after: $after) { nodes { key name } ${PAGE_INFO} }
}`;

const ISSUE_FIELDS = `id identifier title description url createdAt completedAt canceledAt archivedAt trashed dueDate priority estimate
  state { name type }
  team { key name private }
  project { name }
  cycle { number name startsAt endsAt }
  assignee { ${PERSON} }
  creator { ${PERSON} }
  parent { identifier }
  labels(first: ${SMALL_FIRST}) { nodes { ${LABEL_FIELDS} } ${PAGE_INFO} }
  relations(first: ${SMALL_FIRST}) { nodes { ${RELATION_FIELDS} } ${PAGE_INFO} }
  inverseRelations(first: ${SMALL_FIRST}) { nodes { ${RELATION_FIELDS} } ${PAGE_INFO} }
  comments(first: ${COMMENTS_FIRST}) { nodes { ${COMMENT_FIELDS} } ${PAGE_INFO} }`;

const listOf = (operationName: string, fields: string): string =>
  `query ${operationName}($first: Int!, $after: String, $filter: IssueFilter) {
  issues(first: $first, after: $after, filter: $filter, includeArchived: true, orderBy: createdAt) {
    nodes { ${fields} }
    ${PAGE_INFO}
  }
}`;

const ISSUES = listOf('Issues', ISSUE_FIELDS);
// For a page that answers with nothing: which issues it has, from fields that hardly fail, to then ask for one by one.
const ISSUE_REFS = listOf('IssueRefs', 'id identifier trashed parent { identifier } project { name }');
const ISSUE_ONE = `query IssueOne($id: String!) {
  issue(id: $id) { ${ISSUE_FIELDS} }
}`;

// Only what says where its sub-issues go: nothing else of an issue outside the list is read.
const ISSUE_PLACE = `query IssuePlace($id: String!) {
  issue(id: $id) { team { key name } project { name } parent { identifier } }
}`;

/** The rest of one connection of one issue (`issue(id:)` takes the identifier too). `kind` is the name of the connection. */
const issueMore = (kind: Connection): string => `query IssueMore_${kind}($id: String!, $after: String) {
  issue(id: $id) { ${kind}(first: ${MORE_PAGE}, after: $after) { nodes { ${CONNECTIONS[kind]} } ${PAGE_INFO} } }
}`;

interface Page {
  readonly nodes: Record<string, unknown>[];
  readonly hasNext: boolean;
  readonly cursor: string | null;
}

function pageOf(value: unknown): Page {
  const record = isRecord(value) ? value : {};
  const info = isRecord(record.pageInfo) ? record.pageInfo : {};
  const cursor = orNull(info.endCursor);
  // A next page with no cursor to ask for it with could only repeat the first: stop there.
  return { nodes: list(record.nodes), hasNext: info.hasNextPage === true && cursor !== null, cursor };
}

// A name is one line: it goes into the first line of a comment, which is how a comment is found again.
const oneLine = (value: unknown): string | null => orNull(text(value).replace(/\s+/g, ' ').trim());
const person = (value: unknown): string | null => {
  if (!isRecord(value)) return null;
  return oneLine(value.name) ?? oneLine(value.displayName);
};

function toComment(raw: Record<string, unknown>): LinearComment | null {
  const id = orNull(raw.id);
  if (id === null) return null;
  const parent = isRecord(raw.parent) ? orNull(raw.parent.id) : null;
  return {
    id,
    body: text(raw.body),
    createdAt: text(raw.createdAt),
    url: text(raw.url),
    author: person(raw.user) ?? person(raw.botActor) ?? person(raw.externalUser) ?? 'unknown',
    parentId: parent,
  };
}

function toLabel(raw: Record<string, unknown>): LinearLabel | null {
  const name = text(raw.name).trim();
  if (name === '') return null;
  return { name, color: text(raw.color), group: isRecord(raw.parent) ? orNull(raw.parent.name) : null };
}

const TYPES: Readonly<Record<string, readonly [RelationType, RelationType]>> = {
  // [as the issue that owns the relation reads it, as the issue it points at reads it]
  blocks: ['blocks', 'blocked_by'],
  duplicate: ['duplicate_of', 'duplicated_by'],
  related: ['related', 'related'],
  similar: ['similar', 'similar'],
};

/** `own` is true for `relations` (this issue is the `issue` of the relation) and false for `inverseRelations`. */
function toRelation(raw: Record<string, unknown>, own: boolean): LinearRelation | null {
  const pair = TYPES[text(raw.type)];
  const other = isRecord(raw[own ? 'relatedIssue' : 'issue'])
    ? orNull((raw[own ? 'relatedIssue' : 'issue'] as Record<string, unknown>).identifier)
    : null;
  if (!pair || other === null) return null;
  return { type: pair[own ? 0 : 1], identifier: other };
}

const sortComments = (comments: LinearComment[]): LinearComment[] =>
  comments.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));

/** Normalises one issue of an `Issues` answer. `more` has the rest of the connections that did not fit a page. */
function toIssue(
  raw: Record<string, unknown>,
  more: { [K in Connection]: Record<string, unknown>[] },
): LinearIssue | null {
  const identifier = orNull(raw.identifier);
  const team = isRecord(raw.team) ? raw.team : {};
  const state = isRecord(raw.state) ? raw.state : {};
  const cycle = isRecord(raw.cycle) ? raw.cycle : null;
  const parent = isRecord(raw.parent) ? orNull(raw.parent.identifier) : null;
  if (identifier === null) return null;
  const estimate = typeof raw.estimate === 'number' ? raw.estimate : null;
  const priority = typeof raw.priority === 'number' ? raw.priority : 0;
  const labels = more.labels.map(toLabel).filter((entry): entry is LinearLabel => entry !== null);
  const relations = [
    ...more.relations.map((entry) => toRelation(entry, true)),
    ...more.inverseRelations.map((entry) => toRelation(entry, false)),
  ].filter((entry): entry is LinearRelation => entry !== null);
  const comments = sortComments(more.comments.map(toComment).filter((entry): entry is LinearComment => entry !== null));
  return {
    id: text(raw.id),
    identifier,
    title: text(raw.title),
    description: text(raw.description),
    url: text(raw.url),
    createdAt: text(raw.createdAt),
    completedAt: orNull(raw.completedAt),
    canceledAt: orNull(raw.canceledAt),
    archivedAt: orNull(raw.archivedAt),
    dueDate: orNull(raw.dueDate),
    priority,
    estimate,
    state: { name: text(state.name), type: text(state.type) },
    team: { key: text(team.key), name: text(team.name), private: team.private === true },
    project: isRecord(raw.project) ? orNull(raw.project.name) : null,
    cycle:
      cycle && typeof cycle.number === 'number'
        ? {
            number: cycle.number,
            name: orNull(cycle.name),
            startsAt: orNull(cycle.startsAt),
            endsAt: orNull(cycle.endsAt),
          }
        : null,
    assignee: person(raw.assignee),
    creator: person(raw.creator),
    parentIdentifier: parent,
    labels: labels.sort((a, b) => a.name.localeCompare(b.name)),
    relations,
    comments,
  };
}

/**
 * The issues of a page that have a field that could not be read, by their place in the page. An error about anything
 * else (the list itself) ends the read: there is no telling what is missing.
 */
function badIssues(problems: readonly GraphQLProblem[]): Map<number, string> {
  const bad = new Map<number, string>();
  for (const problem of problems) {
    const [root, nodes, index] = problem.path;
    if (root !== 'issues' || nodes !== 'nodes' || typeof index !== 'number')
      throw new LinearError(200, `Issues: ${describeProblem(problem)}`);
    if (!bad.has(index)) bad.set(index, describeProblem(problem));
  }
  return bad;
}

/** One issue of a page of the list: what Linear answered for it, and why it could not be read, when it could not. */
interface Entry {
  readonly raw: Record<string, unknown>;
  readonly problem?: string | undefined;
}

async function readOne(client: LinearClient, identifier: string, ref: Record<string, unknown>): Promise<Entry> {
  try {
    const { data, problems } = await client.request<{ issue?: unknown }>('IssueOne', ISSUE_ONE, { id: identifier });
    const problem = problems[0];
    if (!problem && isRecord(data?.issue)) return { raw: data.issue };
    return { raw: ref, problem: problem ? describeProblem(problem) : 'the issue is not there any more' };
  } catch (error) {
    if (!(error instanceof LinearError) || error.fatal) throw error;
    return { raw: ref, problem: error.message };
  }
}

/**
 * One page of the list. Most fields of an issue may not be null, so an error on one takes the whole answer with it
 * (`data: null`): the issues of such a page are asked for one by one, which finds the ones that can't be read.
 */
async function readIssuePage(
  client: LinearClient,
  variables: Record<string, unknown>,
): Promise<{ entries: Entry[]; page: Page }> {
  const answer = await client.request<{ issues?: unknown }>('Issues', ISSUES, variables);
  const bad = badIssues(answer.problems);
  const whole = answer.data !== null;
  const listed = whole ? answer : await client.request<{ issues?: unknown }>('IssueRefs', ISSUE_REFS, variables);
  // A trashed issue is not asked for again, so what failed of it in this list is all there is to know.
  const badRefs = whole ? bad : badIssues(listed.problems);
  if (listed.data === null) throw new LinearError(200, `Issues: ${[...bad.values()][0]}`);
  const connection = isRecord(listed.data.issues) ? listed.data.issues : {};
  // Not `page.nodes`: the path of an error counts the nodes as they came, a null one too.
  const nodes: unknown[] = Array.isArray(connection.nodes) ? connection.nodes : [];
  const entries: Entry[] = [];
  for (const [index, node] of nodes.entries()) {
    const raw = isRecord(node) ? node : {};
    const identifier = orNull(raw.identifier);
    if (whole) entries.push({ raw, problem: bad.get(index) });
    else if (identifier === null || raw.trashed === true) entries.push({ raw, problem: badRefs.get(index) });
    else entries.push(await readOne(client, identifier, raw));
  }
  return { entries, page: pageOf(connection) };
}

/** Where one issue is, or null when that cannot be read: what goes with it is then left where no guess is made. */
async function readPlace(client: LinearClient, identifier: string): Promise<PlacedIssue | null> {
  try {
    const { data, problems } = await client.request<{ issue?: unknown }>('IssuePlace', ISSUE_PLACE, {
      id: identifier,
    });
    if (!isRecord(data?.issue)) return null;
    const { team, project, parent } = data.issue;
    if (!isRecord(team) || !orNull(team.key)) return null;
    return {
      identifier,
      parentIdentifier: isRecord(parent) ? orNull(parent.identifier) : null,
      project: isRecord(project) ? orNull(project.name) : null,
      team: { key: text(team.key), name: text(team.name) },
      ...(problems.length === 0 ? {} : { partlyRead: true }),
    };
  } catch (error) {
    // A 403 for this one issue says nothing about the key, which has just read the list: the parent stays unknown.
    if (!(error instanceof LinearError) || (error.fatal && error.status !== 403)) throw error;
    return null;
  }
}

/**
 * `data` with the places of the parents `wanted` asks for, and of those it asks for once it has them (a parent outside
 * the list may have one too). Each is asked for once; one that cannot be read stays unknown.
 */
export async function withOutsidePlaces(
  client: LinearClient,
  data: LinearData,
  wanted: (data: LinearData) => readonly string[],
): Promise<LinearData> {
  const asked = new Set<string>();
  const outsidePlaces: PlacedIssue[] = [];
  const read = { ...data, outsidePlaces };
  for (;;) {
    const refs = wanted(read).filter((ref) => !asked.has(ref));
    if (refs.length === 0) return read;
    for (const ref of refs) {
      asked.add(ref);
      const place = await readPlace(client, ref);
      if (place) outsidePlaces.push(place);
    }
  }
}

/** Every item of a connection the first page of an issue did not hold. */
async function readMore(
  client: LinearClient,
  identifier: string,
  kind: Connection,
  first: Page,
): Promise<Record<string, unknown>[]> {
  const nodes = [...first.nodes];
  let { hasNext, cursor } = first;
  while (hasNext) {
    const data = await client.query<{ issue?: Record<string, unknown> }>(`IssueMore_${kind}`, issueMore(kind), {
      id: identifier,
      after: cursor,
    });
    // Deleted, or no longer visible, since the list was read: without this the rest would be silently missing.
    if (!isRecord(data.issue)) throw new LinearError(200, `IssueMore_${kind}: the issue is not there any more`);
    const next = pageOf(data.issue[kind]);
    nodes.push(...next.nodes);
    hasNext = next.hasNext && next.cursor !== cursor;
    cursor = next.cursor;
  }
  return nodes;
}

/**
 * The workspace of the key's person: its teams, and every issue (archived ones too) of the teams in `teams` (keys, any
 * case), or of all teams when `teams` is null. Only reads.
 */
export async function readLinear(client: LinearClient, teams: readonly string[] | null): Promise<LinearData> {
  let organization = { name: '', urlKey: '' };
  const known: { key: string; name: string }[] = [];
  let after: string | null = null;
  do {
    const data: { organization?: Record<string, unknown>; teams?: unknown } = await client.query(
      'Workspace',
      WORKSPACE,
      {
        after,
      },
    );
    const org = isRecord(data.organization) ? data.organization : {};
    organization = { name: text(org.name), urlKey: text(org.urlKey) };
    const page = pageOf(data.teams);
    for (const node of page.nodes) known.push({ key: text(node.key), name: text(node.name) });
    after = page.hasNext ? page.cursor : null;
  } while (after !== null);
  if (organization.urlKey === '') throw new PreflightError(['Linear did not say which workspace the key belongs to']);

  const wanted = teams === null ? null : teams.map((key) => key.toUpperCase());
  if (wanted !== null) {
    const missing = wanted.filter((key) => !known.some((team) => team.key.toUpperCase() === key));
    if (missing.length > 0) {
      throw new PreflightError([
        `no Linear team with the key ${missing.join(', ')} (teams the key can see: ${known.map((team) => team.key).join(', ') || 'none'})`,
      ]);
    }
  }
  const filter =
    wanted === null
      ? {}
      : {
          team: {
            key: { in: known.filter((team) => wanted.includes(team.key.toUpperCase())).map((team) => team.key) },
          },
        };

  const issues: LinearIssue[] = [];
  const unreadable: Unreadable[] = [];
  let trashed = 0;
  const trashedPlaces: PlacedIssue[] = [];
  const projects = new Set<string>();
  const seen = new Set<string>();
  after = null;
  do {
    const { entries, page }: { entries: Entry[]; page: Page } = await readIssuePage(client, {
      first: ISSUES_PAGE,
      after,
      filter,
    });
    for (const { raw, problem } of entries) {
      const identifier = orNull(raw.identifier);
      if (identifier !== null && seen.has(identifier)) continue;
      if (identifier !== null) seen.add(identifier);
      const project = isRecord(raw.project) ? orNull(raw.project.name) : null;
      if (project !== null) projects.add(project);
      const parentRef = isRecord(raw.parent) ? orNull(raw.parent.identifier) : null;
      if (raw.trashed === true) {
        trashed++;
        if (identifier !== null) {
          const key = identifier.slice(0, identifier.lastIndexOf('-'));
          const team = known.find((entry) => entry.key === key) ?? { key, name: key };
          const unread = problem === undefined ? {} : { partlyRead: true };
          trashedPlaces.push({ identifier, parentIdentifier: parentRef, project, team, ...unread });
        }
        continue;
      }
      const ref = identifier ?? `an issue with no identifier (id ${text(raw.id) || 'unknown'})`;
      if (problem !== undefined || identifier === null) {
        unreadable.push({ ref, message: problem ?? 'Linear gave no identifier', parentRef });
        continue;
      }
      try {
        const more = {} as { [K in Connection]: Record<string, unknown>[] };
        for (const kind of Object.keys(CONNECTIONS) as Connection[]) {
          more[kind] = await readMore(client, identifier, kind, pageOf(raw[kind]));
        }
        const issue = toIssue(raw, more);
        if (issue) issues.push(issue);
      } catch (error) {
        if (!(error instanceof LinearError) || error.fatal) throw error;
        unreadable.push({ ref, message: error.message, parentRef });
      }
    }
    after = page.hasNext ? page.cursor : null;
  } while (after !== null);

  issues.sort(
    (a, b) =>
      a.createdAt.localeCompare(b.createdAt) || a.identifier.localeCompare(b.identifier, 'en', { numeric: true }),
  );
  return { organization, teams: known, projects: [...projects], issues, unreadable, trashed, trashedPlaces };
}
