import { createHash } from 'node:crypto';

// The only way an importer reaches Thrustq: the HTTP API of docs/guides/api.md, with a personal access token. It
// never touches the database. The token is held here and nowhere else, goes only into the Authorization header, and
// is scrubbed from every message this module makes.

export interface Me {
  readonly user: { readonly id: string; readonly email: string; readonly name: string | null };
  readonly workspace: {
    readonly id: string;
    readonly name: string;
    readonly slug: string;
    readonly role: string;
  } | null;
}
export interface Team {
  readonly id: string;
  readonly name: string;
  readonly default_project_id: string;
  readonly estimate_scale?: string;
}
export interface Project {
  readonly id: string;
  readonly team_id: string;
  readonly name: string;
  readonly prefix: string;
  readonly archived: boolean;
}
export interface LabelRef {
  readonly id: string;
  readonly name: string;
  readonly color: string;
}
export interface IssueSummary {
  readonly id: string;
  readonly key: string;
  readonly number: number;
  readonly title: string;
  readonly status: string;
  /** The name of the team's status inside that category. */
  readonly status_name?: string | null;
  readonly priority?: string;
  readonly labels: readonly LabelRef[];
  readonly project: { readonly id: string; readonly name: string; readonly prefix: string };
  readonly parent: { readonly id: string; readonly key: string } | null;
}
export interface CommentItem {
  readonly id: string;
  readonly author: { readonly id: string; readonly name: string | null };
  readonly body: string;
  /** The first comment of the thread this one replies in. */
  readonly parent_id?: string | null;
}
/** A relation as the issue that lists it reads it, with the issue at the other end. */
export interface RelationItem {
  readonly id: string;
  readonly type: string;
  readonly issue: { readonly id: string; readonly key: string };
}
export interface Page<T> {
  readonly items: readonly T[];
  readonly next_cursor: string | null;
}
export interface IssueDetail extends IssueSummary {
  readonly creator: { readonly id: string; readonly name: string | null };
  readonly description: string;
  readonly comments: Page<CommentItem>;
  /** At most 100, oldest first, only to issues the token's person can see. */
  readonly relations: readonly RelationItem[];
}

/** A refusal or failure of the API, with what its body says. Never carries a header or the token. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | null;
  /** On `422 idempotency_key_reused`: what the first request with the key made, when the API names it. */
  readonly resourceId: string | null;
  constructor(
    status: number,
    code: string,
    message: string,
    requestId: string | null,
    resourceId: string | null = null,
  ) {
    super(`${status} ${code}: ${message}${requestId ? ` (request ${requestId})` : ''}`);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.resourceId = resourceId;
  }
}

export interface ClientOptions {
  readonly baseUrl: string;
  readonly token: string;
  /** Writes in a sliding minute. The API allows 60 per token; this stays under it. */
  readonly writesPerMinute?: number;
  readonly fetch?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

/** What a request answered, and whether it is the stored answer of an earlier write (`Idempotent-Replayed`). */
export interface Answer<T> {
  readonly value: T;
  readonly replayed: boolean;
}

const WINDOW_MS = 60_000;
const MAX_ATTEMPTS = 6;

/** The address of the API: https, except for this machine (a local stack has no certificate). */
export function parseBaseUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('THRUSTQ_URL is not an address (use https://thrustq.example.com)');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new Error('THRUSTQ_URL must be https (http is accepted only for localhost): the token is sent to it');
  }
  return `${url.origin}`;
}

export function checkToken(token: string | undefined): string {
  if (!token) throw new Error('THRUSTQ_TOKEN is not set: make a token on the API tokens page (see the guide)');
  if (!/^tq_pat_[A-Za-z0-9_-]{20,}$/.test(token))
    throw new Error('THRUSTQ_TOKEN does not look like a Thrustq token (tq_pat_…)');
  return token;
}

/**
 * A stable `Idempotency-Key` for something the import makes. The same prefix (one per source, for example
 * `gh-import`), scope (the repository, the Linear team, ...) and item always give the same key, so a retry of a write
 * the server did run answers with the first result. A prefix of up to 40 characters keeps the key within the API's
 * 128.
 */
export function idempotencyKey(prefix: string, scope: string, item: string): string {
  // The API takes printable ASCII without spaces, 1 to 128 characters: a label name ("good first issue", "błąd") is hashed.
  const part = /^[A-Za-z0-9_-]{1,64}$/.test(item)
    ? item
    : `h${createHash('sha256').update(item).digest('hex').slice(0, 24)}`;
  return `${prefix}-${createHash('sha256').update(scope).digest('hex').slice(0, 12)}-${part}`;
}

/**
 * The id the API gives what a write with this key creates: `RequestIds.row` in
 * `apps/api/src/issue-api/idempotency.ts`, repeated here because a script can't import the app. One test vector is in
 * both, so change them together. The importer finds by it what a run made with keys it no longer sends.
 */
export function createdId(userId: string, key: string, row: 'issue' | 'comment'): string {
  const bytes = createHash('sha256').update(['thrustq-api-row', userId, key, row].join('\u0000'), 'utf8').digest();
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString('hex', 0, 16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export class ThrustqClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly writesPerMinute: number;
  private readonly doFetch: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  private readonly writes: number[] = [];

  constructor(options: ClientOptions) {
    this.baseUrl = options.baseUrl;
    this.token = options.token;
    this.writesPerMinute = options.writesPerMinute ?? 50;
    this.doFetch = options.fetch ?? fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.now = options.now ?? Date.now;
  }

  /** The text without the token, for any message that may be printed. */
  scrub(text: string): string {
    return text.split(this.token).join('tq_pat_…');
  }

  async get<T>(path: string): Promise<T> {
    return (await this.request<T>('GET', path, undefined, undefined)).value;
  }

  /** A write: paced under the token's limit, and retried with the same key, so a retry never writes twice. */
  async post<T>(path: string, body: unknown, key: string): Promise<T> {
    return (await this.create<T>(path, body, key)).value;
  }

  /** `post` that also says whether the answer is the stored one of an earlier write, which made nothing now. */
  create<T>(path: string, body: unknown, key: string): Promise<Answer<T>> {
    return this.request<T>('POST', path, body, key);
  }

  /** Waits until another write fits in the minute, and counts it. */
  private async pace(): Promise<void> {
    for (;;) {
      const now = this.now();
      while (this.writes.length > 0 && now - (this.writes[0] ?? now) >= WINDOW_MS) this.writes.shift();
      if (this.writes.length < this.writesPerMinute) {
        this.writes.push(now);
        return;
      }
      await this.sleep((this.writes[0] ?? now) + WINDOW_MS - now + 50);
    }
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    body: unknown,
    key: string | undefined,
  ): Promise<Answer<T>> {
    // Whether an earlier attempt of this request may have run the write: its retry is answered as a replay too.
    let mayHaveRun = false;
    for (let attempt = 1; ; attempt++) {
      if (method === 'POST') await this.pace();
      let response: Response;
      try {
        response = await this.doFetch(`${this.baseUrl}${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${this.token}`,
            Accept: 'application/json',
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
            ...(key === undefined ? {} : { 'Idempotency-Key': key }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(30_000),
        });
      } catch (error) {
        if (attempt >= MAX_ATTEMPTS) throw new Error(this.scrub(`${method} ${path}: ${describeFailure(error)}`));
        mayHaveRun = true;
        await this.sleep(backoff(attempt));
        continue;
      }
      if (response.ok) {
        const replayed = !mayHaveRun && response.headers.get('idempotent-replayed') === 'true';
        return { value: (await response.json()) as T, replayed };
      }
      const failure = await readError(response);
      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt >= MAX_ATTEMPTS) throw failure;
      // A 429 ran nothing.
      if (response.status !== 429) mayHaveRun = true;
      const wait = response.status === 429 ? retryAfter(response) : backoff(attempt);
      await this.sleep(wait);
    }
  }
}

function describeFailure(error: unknown): string {
  return error instanceof Error ? `${error.name}${error.message ? `: ${error.message}` : ''}` : 'request failed';
}

/** 1 s, 2 s, 4 s… and no more than 30 s. */
const backoff = (attempt: number): number => Math.min(30_000, 1000 * 2 ** (attempt - 1));

/** `Retry-After` in seconds, clamped to something a person would wait for. */
function retryAfter(response: Response): number {
  const seconds = Number(response.headers.get('retry-after'));
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 120) * 1000 + 250 : 5000;
}

/** The first few `issues` of an error body: `title: Too big; label_ids.0: Invalid UUID`. */
function describeIssues(issues: readonly unknown[]): string {
  const shown = issues.slice(0, 5).map((issue) => {
    const { path, message } = (typeof issue === 'object' && issue !== null ? issue : {}) as Record<string, unknown>;
    const at = Array.isArray(path) && path.length > 0 ? `${path.join('.')}: ` : '';
    return `${at}${typeof message === 'string' ? message : 'not valid'}`;
  });
  return `${shown.join('; ')}${issues.length > shown.length ? '; …' : ''}`;
}

async function readError(response: Response): Promise<ApiError> {
  let code = 'error';
  let message = response.statusText || 'request failed';
  let requestId: string | null = null;
  let resourceId: string | null = null;
  try {
    const body: unknown = await response.json();
    if (typeof body === 'object' && body !== null) {
      const fields = body as Record<string, unknown>;
      if (typeof fields.code === 'string') code = fields.code;
      if (typeof fields.message === 'string') message = fields.message;
      if (typeof fields.requestId === 'string') requestId = fields.requestId;
      // A 400 says which fields it is about.
      if (Array.isArray(fields.issues) && fields.issues.length > 0) message += ` (${describeIssues(fields.issues)})`;
      if (typeof fields.resource_id === 'string') resourceId = fields.resource_id;
    }
  } catch {
    // An answer that is not JSON (a proxy's page): the status says enough.
  }
  return new ApiError(response.status, code, message, requestId, resourceId);
}
