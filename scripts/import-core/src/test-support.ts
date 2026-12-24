import { createdId } from './client.ts';

// What the tests of every importer share: a token that passes the check, and a small in-memory stand-in for the
// Thrustq API that answers like the real one for the routes an importer uses (docs/guides/api.md).

export const TOKEN = 'tq_pat_0123456789abcdefghijklmnopqrstuvwxyzABCDEFG';

interface Stored {
  id: string;
  key: string;
  number: number;
  title: string;
  description: string;
  status: string;
  priority: string;
  labels: { id: string; name: string; color: string }[];
  project: { id: string; name: string; prefix: string };
  parent: { id: string; key: string } | null;
  comments: { id: string; author: { id: string; name: string }; body: string; parent_id: string | null }[];
  status_id?: string;
  status_name?: string;
  estimate?: number;
  creator: { id: string; name: string };
}

interface StoredRelation {
  id: string;
  issueId: string;
  relatedIssueId: string;
  type: 'blocks' | 'related' | 'duplicate_of';
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const replayed = (body: unknown): Response => json(201, body, { 'idempotent-replayed': 'true' });
const notFound = (): Response => json(404, { code: 'not_found', message: 'Not found' });
const archived = (): Response => json(409, { code: 'conflict', message: 'The project is archived' });
/** `id_conflict` as the API answers it (apps/api/src/issue-api/rejections.ts). */
const idConflict = (): Response => json(409, { code: 'conflict', message: 'This id is already in use' });

/** An in-memory Thrustq: one workspace, a team "Core" with its Triage project and two projects, no issues. */
export class FakeThrustq {
  readonly workspaceId: string;
  readonly teamId = '22222222-2222-4222-8222-222222222222';
  readonly projects = [
    { id: 'p-triage', team_id: this.teamId, name: 'Triage', prefix: 'COR', archived: false },
    { id: 'p-api', team_id: this.teamId, name: 'API', prefix: 'API', archived: false },
    { id: 'p-web', team_id: this.teamId, name: 'Web app', prefix: 'WEB', archived: false },
  ];
  labels: { id: string; name: string; color: string }[] = [];
  /** The team's estimate scale and statuses, and the person's role in the workspace. */
  estimateScale = 'none';
  role: 'owner' | 'admin' | 'member' = 'owner';
  teamStatuses = [
    ['backlog', 'Backlog'],
    ['todo', 'Todo'],
    ['in_progress', 'In Progress'],
    ['in_review', 'In Review'],
    ['done', 'Done'],
    ['canceled', 'Canceled'],
  ].map(([category = '', name = '']) => ({ id: `status-${category}`, team_id: this.teamId, category, name }));
  issues: Stored[] = [];
  relations: StoredRelation[] = [];
  /** What each key made. The API keeps keys for the person, not for a workspace. */
  readonly replays: Map<string, unknown>;
  /** A refusal is stored under its key like a success is, and answered again (apps/api/src/sync/push.service.ts). */
  readonly refusals: Map<string, { status: number; body: unknown }>;
  /** Ids of the issues and comments ever made, which stay taken when the row is deleted or out of the person's sight. */
  private readonly taken: Set<string>;
  /** Which request each key is for, and what it made (apps/api/src/issue-api/issue-writer.service.ts, `claim`). */
  private readonly claims: Map<string, { path: string; body: string; id: unknown }>;
  readonly requests: { method: string; path: string; key: string | null; body: unknown }[] = [];
  /** What `GET /api/tokens/self` says the token may do. */
  tokenScope: 'read' | 'read_write' = 'read_write';
  /** Throws or answers a failure for a request, to test failure handling. */
  failWhen: (method: string, path: string, body: unknown) => Response | null = () => null;
  private counters = new Map<string, number>();
  private ids = 0;

  /**
   * With `left`, the same person after leaving that workspace for another (one person is in one workspace, D13): no
   * issues yet, and the keys they used there.
   */
  constructor(left?: FakeThrustq) {
    this.workspaceId = left ? '33333333-3333-4333-8333-333333333333' : 'aaaaaaaa-1111-4111-8111-111111111111';
    this.replays = left?.replays ?? new Map();
    this.refusals = left?.refusals ?? new Map();
    this.taken = left?.taken ?? new Set();
    this.claims = left?.claims ?? new Map();
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    const path = `${url.pathname}${url.search}`;
    this.requests.push({ method, path, key: headers.get('idempotency-key'), body });
    if (headers.get('authorization') !== `Bearer ${TOKEN}`)
      return json(401, { code: 'unauthorized', message: 'Unauthorized' });
    const requestKey = headers.get('idempotency-key');
    // The real rule (apps/api/src/issue-api/idempotency.ts): 1 to 128 printable ASCII characters, no space.
    if (requestKey !== null && !/^[\x21-\x7e]{1,128}$/.test(requestKey))
      return json(400, { code: 'validation_failed', message: 'Must be 1 to 128 printable characters' });
    // The same key for another target or body is refused, as long as the API remembers the key.
    const claim = requestKey === null ? undefined : this.claims.get(requestKey);
    if (claim && requestKey !== null && (this.replays.has(requestKey) || this.refusals.has(requestKey))) {
      if (claim.path !== path || claim.body !== JSON.stringify(body)) {
        return json(422, {
          code: 'idempotency_key_reused',
          message: 'This Idempotency-Key was already used for a different request',
          resource_id: claim.path === path ? claim.id : undefined,
        });
      }
    }
    const refused = requestKey === null ? undefined : this.refusals.get(requestKey);
    if (refused) return json(refused.status, refused.body);
    const response = this.failWhen(method, path, body) ?? this.route(method, url, requestKey, body);
    // What the rules of the write refuse is stored, which for these routes is a 409. What is answered before the write
    // runs is not (a 401, a read-only token's 403, a body that is not valid, the 404 of an issue the person can't see),
    // nor is a 429 or a 5xx.
    if (requestKey !== null && response.status === 409) {
      this.refusals.set(requestKey, { status: 409, body: await response.clone().json() });
    }
    if (requestKey !== null && method === 'POST' && (response.ok || response.status === 409)) {
      const answer = response.ok ? ((await response.clone().json()) as { id?: unknown }) : {};
      this.claims.set(requestKey, { path, body: JSON.stringify(body), id: answer.id });
    }
    return response;
  };

  /** As the cleanup job does after 30 days: the answers stored under the keys go, the rows they made stay. */
  forget(): void {
    this.replays.clear();
    this.refusals.clear();
  }

  private isArchived(projectId: string): boolean {
    return this.projects.some((entry) => entry.id === projectId && entry.archived);
  }

  private next(prefix: string): string {
    return `${prefix}-${++this.ids}`;
  }

  /** The `id_conflict` of a create: it names the person's own issue at the spare id of the key, as the API does. */
  private conflict(key: string | null): Response {
    const spare = key && createdId('spare', key, 'issue');
    if (!this.issues.some((entry) => entry.id === spare && entry.creator.id === 'u1')) return idConflict();
    return json(409, { code: 'conflict', message: 'This id is already in use', resource_id: spare });
  }

  /** The id of a new issue. Another person's row at the key's id sends it to a spare one the client can't work out. */
  private takeIssue(key: string | null): string | null {
    const usual = key && createdId('u1', key, 'issue');
    if (!key || !this.issues.some((entry) => entry.id === usual && entry.creator.id !== 'u1'))
      return this.take(key, 'issue');
    const spare = createdId('spare', key, 'issue');
    if (this.taken.has(spare)) return null;
    this.taken.add(spare);
    return spare;
  }

  /** The id of a new row, or null for `id_conflict`: what its key would make is there already, or was. */
  private take(key: string | null, row: 'issue' | 'comment'): string | null {
    const id = key ? createdId('u1', key, row) : this.next(row);
    if (this.taken.has(id)) return null;
    this.taken.add(id);
    return id;
  }

  private summary(issue: Stored) {
    const { comments: _comments, description: _description, ...rest } = issue;
    return rest;
  }

  /** The relations of an issue as it reads them, as the API's answer has them. */
  relationsOf(issue: Stored) {
    const turned = { blocks: 'blocked_by', related: 'related', duplicate_of: 'duplicated_by' } as const;
    return this.relations.flatMap((entry) => {
      const own = entry.issueId === issue.id;
      if (!own && entry.relatedIssueId !== issue.id) return [];
      const other = this.issues.find((found) => found.id === (own ? entry.relatedIssueId : entry.issueId));
      if (!other) return [];
      return [{ id: entry.id, type: own ? entry.type : turned[entry.type], issue: { id: other.id, key: other.key } }];
    });
  }

  private detail(issue: Stored, commentsLimit = 50) {
    return {
      ...issue,
      relations: this.relationsOf(issue),
      comments: {
        items: issue.comments.slice(0, commentsLimit),
        next_cursor: issue.comments.length > commentsLimit ? String(commentsLimit) : null,
      },
    };
  }

  private route(method: string, url: URL, key: string | null, body: unknown): Response {
    const ws = `/api/workspaces/${this.workspaceId}`;
    const path = url.pathname;
    if (method === 'GET' && path === '/api/auth/me') {
      return json(200, {
        user: { id: 'u1', email: 'a@example.test', name: 'A' },
        workspace: { id: this.workspaceId, name: 'Acme', slug: 'acme', role: this.role },
      });
    }
    if (method === 'GET' && path === '/api/tokens/self') return json(200, { scope: this.tokenScope });
    if (method === 'GET' && path === `${ws}/teams`) {
      return json(200, {
        teams: [{ id: this.teamId, name: 'Core', default_project_id: 'p-triage', estimate_scale: this.estimateScale }],
      });
    }
    if (method === 'GET' && path === `${ws}/statuses`) return json(200, { team_statuses: this.teamStatuses });
    if (method === 'POST' && path === `${ws}/teams/${this.teamId}/statuses`) {
      const { name, category } = body as { name: string; category: string };
      const replay = key ? this.replays.get(key) : undefined;
      if (replay) return json(201, replay, { 'idempotent-replayed': 'true' });
      if (this.role === 'member') return json(403, { code: 'forbidden', message: 'Forbidden' });
      if (this.teamStatuses.some((entry) => entry.name.toLowerCase() === name.toLowerCase())) {
        return json(409, { code: 'conflict', message: 'The team has a status with this name' });
      }
      const status = { id: this.next('status'), team_id: this.teamId, category, name };
      this.teamStatuses.push(status);
      if (key) this.replays.set(key, status);
      return json(201, status);
    }
    if (method === 'GET' && path === `${ws}/projects`) return json(200, { projects: this.projects });
    if (method === 'GET' && path === `${ws}/labels`) return json(200, { labels: this.labels });
    if (method === 'POST' && path === `${ws}/labels`) {
      const { name, color } = body as { name: string; color: string };
      const replay = key ? this.replays.get(key) : undefined;
      if (replay) return json(201, replay, { 'idempotent-replayed': 'true' });
      if (this.labels.some((entry) => entry.name.toLowerCase() === name.toLowerCase())) {
        return json(409, { code: 'conflict', message: 'A label with this name exists', requestId: 'r1' });
      }
      const label = { id: this.next('label'), name, color };
      this.labels.push(label);
      if (key) this.replays.set(key, label);
      return json(201, label);
    }
    if (method === 'GET' && path === `${ws}/issues`) {
      const text = (url.searchParams.get('q') ?? '').toLowerCase();
      const found = this.issues.filter((entry) => entry.description.toLowerCase().includes(text));
      return json(200, { items: found.map((entry) => this.summary(entry)), next_cursor: null });
    }
    if (method === 'POST' && path === `${ws}/issues`) {
      // A retried write answers what it made as it is now (apps/api/src/issue-api/issue-writer.service.ts).
      const replay = key ? (this.replays.get(key) as { id: string } | undefined) : undefined;
      if (replay) {
        const now = this.issues.find((entry) => entry.id === replay.id);
        return now ? replayed(this.detail(now)) : notFound();
      }
      const input = body as Record<string, unknown>;
      const parent = input.parent_id ? this.issues.find((entry) => entry.id === input.parent_id) : undefined;
      if (input.parent_id && !parent) return json(404, { code: 'not_found', message: 'Not found' });
      if (parent?.parent) return json(409, { code: 'conflict', message: "Can't make this a sub-issue" });
      const project = parent
        ? parent.project
        : input.project_id
          ? this.projects.find((entry) => entry.id === input.project_id)
          : this.projects.find((entry) => entry.id === 'p-triage');
      if (!project) return json(404, { code: 'not_found', message: 'Not found' });
      if (this.isArchived(project.id)) return archived();
      const id = this.takeIssue(key);
      if (id === null) return this.conflict(key);
      const number = (this.counters.get(project.id) ?? 0) + 1;
      this.counters.set(project.id, number);
      const stored: Stored = {
        id,
        key: `${project.prefix}-${number}`,
        number,
        title: String(input.title).trim(),
        description: String(input.description ?? ''),
        status:
          this.teamStatuses.find((entry) => entry.id === input.status_id)?.category ??
          String(input.status ?? 'backlog'),
        ...(input.status_id === undefined
          ? {}
          : {
              status_id: String(input.status_id),
              status_name: this.teamStatuses.find((entry) => entry.id === input.status_id)?.name ?? '',
            }),
        ...(input.estimate === undefined ? {} : { estimate: Number(input.estimate) }),
        priority: String(input.priority ?? 'none'),
        labels: ((input.label_ids as string[] | undefined) ?? []).flatMap((id) =>
          this.labels.filter((entry) => entry.id === id),
        ),
        project: { id: project.id, name: project.name, prefix: project.prefix },
        parent: parent ? { id: parent.id, key: parent.key } : null,
        comments: [],
        creator: { id: 'u1', name: 'A' },
      };
      this.issues.push(stored);
      const answer = this.detail(stored);
      if (key) this.replays.set(key, answer);
      return json(201, answer);
    }
    const labelPath = /^\/api\/issues\/([^/]+)\/labels$/.exec(path);
    if (method === 'POST' && labelPath) {
      const target = this.issues.find((entry) => entry.id === labelPath[1]);
      const label = this.labels.find((entry) => entry.id === (body as { label_id: string }).label_id);
      if (!target || !label) return json(404, { code: 'not_found', message: 'Not found' });
      const replay = key ? this.replays.get(key) : undefined;
      if (!replay && !target.labels.some((entry) => entry.id === label.id)) target.labels.push(label);
      if (key) this.replays.set(key, true);
      return json(200, this.detail(target));
    }
    const relationPath = /^\/api\/issues\/([^/]+)\/relations$/.exec(path);
    if (method === 'POST' && relationPath) {
      const input = body as { type: string; related_issue: string };
      const own = this.issues.find((entry) => entry.id === relationPath[1]);
      const other = this.issues.find((entry) => entry.id === input.related_issue || entry.key === input.related_issue);
      if (!own || !other) return json(404, { code: 'not_found', message: 'Not found' });
      if (own === other) return json(400, { code: 'validation_failed', message: 'An issue cannot relate to itself' });
      // As `canonicalIssueRelation` in packages/shared: one row per pair and type, `related` in id order.
      const swapped = input.type === 'blocked_by' || input.type === 'duplicated_by';
      const types: Record<string, StoredRelation['type']> = {
        blocks: 'blocks',
        blocked_by: 'blocks',
        duplicate_of: 'duplicate_of',
        duplicated_by: 'duplicate_of',
      };
      const type = types[input.type] ?? 'related';
      let [issueId, relatedIssueId] = swapped ? [other.id, own.id] : [own.id, other.id];
      if (type === 'related' && issueId > relatedIssueId) [issueId, relatedIssueId] = [relatedIssueId, issueId];
      const replay = key ? this.replays.get(key) : undefined;
      const known = this.relations.some(
        (entry) => entry.type === type && entry.issueId === issueId && entry.relatedIssueId === relatedIssueId,
      );
      if (!replay && !known) this.relations.push({ id: this.next('relation'), issueId, relatedIssueId, type });
      if (key) this.replays.set(key, true);
      return json(200, this.detail(own));
    }
    const issuePath = /^\/api\/issues\/([^/]+)(\/comments)?$/.exec(path);
    if (issuePath) {
      const target = this.issues.find((entry) => entry.id === issuePath[1]);
      if (!target) return json(404, { code: 'not_found', message: 'Not found' });
      if (method === 'GET' && !issuePath[2])
        return json(200, this.detail(target, Number(url.searchParams.get('comments_limit') ?? 50)));
      if (method === 'GET') {
        const from = Number(url.searchParams.get('cursor') ?? 0);
        const limit = Number(url.searchParams.get('limit') ?? 50);
        const items = target.comments.slice(from, from + limit);
        return json(200, { items, next_cursor: from + limit < target.comments.length ? String(from + limit) : null });
      }
      if (method === 'POST' && issuePath[2]) {
        const replay = key ? (this.replays.get(key) as { id: string } | undefined) : undefined;
        if (replay) {
          const now = target.comments.find((entry) => entry.id === replay.id);
          return now ? replayed(now) : notFound();
        }
        if (this.isArchived(target.project.id)) return archived();
        const id = this.take(key, 'comment');
        if (id === null) return idConflict();
        const input = body as { body: string; parent_id?: string };
        const parent = input.parent_id ? target.comments.find((entry) => entry.id === input.parent_id) : undefined;
        if (input.parent_id && !parent) return notFound();
        if (parent?.parent_id) return json(409, { code: 'conflict', message: 'A reply cannot be replied to' });
        const made = {
          id,
          author: { id: 'u1', name: 'A' },
          body: String(input.body),
          parent_id: input.parent_id ?? null,
        };
        target.comments.push(made);
        if (key) this.replays.set(key, made);
        return json(201, made);
      }
    }
    return json(404, { code: 'not_found', message: 'Not found' });
  }
}
