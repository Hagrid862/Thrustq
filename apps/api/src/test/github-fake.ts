import { createVerify, generateKeyPairSync } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

// A GitHub that lives in memory, for the GitHub App's tests: the endpoints the app calls, with the checks that matter
// (the app's JWT is signed by its key, an installation token reaches only its repositories). It never leaves the machine.

export interface FakeUser {
  readonly id: number;
  readonly login: string;
  readonly type?: string;
}

export interface FakeComment {
  id: number;
  body: string;
  user: FakeUser;
  author_association: string;
  created_at: string;
  updated_at: string;
  performed_via_github_app: { id: number } | null;
}

export interface FakeIssue {
  number: number;
  title: string;
  body: string | null;
  state: 'open' | 'closed';
  state_reason: string | null;
  labels: { name: string }[];
  assignees: FakeUser[];
  user: FakeUser;
  author_association: string;
  pull_request?: unknown;
  performed_via_github_app: { id: number } | null;
  created_at: string;
  updated_at: string;
  comments: FakeComment[];
}

export interface FakeRepository {
  readonly id: number;
  readonly fullName: string;
  private: boolean;
  readonly installationId: number;
  readonly issues: Map<number, FakeIssue>;
  /** Comments on commits and pull requests, by commit hash or `pr-<number>`. */
  readonly linkbacks: Map<string, FakeComment[]>;
  readonly checkRuns: Map<string, { status: string; conclusion: string | null }[]>;
  readonly reviews: Map<number, { user: FakeUser; state: string; author_association: string }[]>;
  /** Who may be assigned; GitHub ignores anybody else without saying so. */
  readonly assignable: Set<string>;
}

export const APP_ID = 4242;
export const APP_SLUG = 'thrustq-test';
const BOT: FakeUser = { id: 9000, login: `${APP_SLUG}[bot]`, type: 'Bot' };

export class FakeGithub {
  url = '';
  readonly repositories = new Map<string, FakeRepository>();
  readonly users = new Map<number, FakeUser>();
  /** Codes of the account sign-in, and whose account each is. */
  readonly oauthCodes = new Map<string, FakeUser>();
  /** Every request that changed something: `METHOD path`. */
  readonly writes: string[] = [];
  readonly webhookSecret = 'fake-webhook-secret';
  private readonly keys = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  });
  private server: Server | undefined;
  private nextId = 1000;
  /** Set to answer every request with this status, as a GitHub that is down does. */
  failWith: number | null = null;
  /** Awaited before a request is answered: what happens here meanwhile. */
  before: ((method: string, path: string) => Promise<void>) | null = null;

  get privateKey(): string {
    return this.keys.privateKey;
  }

  async start(port = 0): Promise<this> {
    this.server = createServer((request, response) => void this.handle(request, response));
    await new Promise<void>((resolve) => this.server?.listen(port, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise((resolve) => this.server?.close(resolve));
  }

  user(login: string): FakeUser {
    const user = { id: ++this.nextId, login };
    this.users.set(user.id, user);
    return user;
  }

  repository(fullName: string, options: { private?: boolean; installationId?: number } = {}): FakeRepository {
    const repository: FakeRepository = {
      id: ++this.nextId,
      fullName,
      private: options.private ?? true,
      installationId: options.installationId ?? 77,
      issues: new Map(),
      linkbacks: new Map(),
      checkRuns: new Map(),
      reviews: new Map(),
      assignable: new Set(),
    };
    this.repositories.set(fullName, repository);
    return repository;
  }

  issue(repository: FakeRepository, values: Partial<FakeIssue> & { user: FakeUser }): FakeIssue {
    const number = values.number ?? repository.issues.size + 1;
    const now = new Date().toISOString();
    const issue: FakeIssue = {
      number,
      title: `GitHub issue ${number}`,
      body: '',
      state: 'open',
      state_reason: null,
      labels: [],
      assignees: [],
      author_association: 'OWNER',
      performed_via_github_app: null,
      created_at: now,
      updated_at: now,
      comments: [],
      ...values,
    };
    repository.issues.set(number, issue);
    return issue;
  }

  comment(issue: FakeIssue, user: FakeUser, body: string): FakeComment {
    const comment = this.newComment(user, body, null);
    issue.comments.push(comment);
    return comment;
  }

  private newComment(user: FakeUser, body: string, app: { id: number } | null): FakeComment {
    const now = new Date().toISOString();
    return {
      id: ++this.nextId,
      body,
      user,
      author_association: 'OWNER',
      created_at: now,
      updated_at: now,
      performed_via_github_app: app,
    };
  }

  private issueJson(repository: FakeRepository, issue: FakeIssue) {
    const { comments: _, ...rest } = issue;
    return { ...rest, html_url: `https://github.com/${repository.fullName}/issues/${issue.number}` };
  }

  private commentJson(repository: FakeRepository, issue: FakeIssue, comment: FakeComment) {
    return { ...comment, issue_url: `${this.url}/repos/${repository.fullName}/issues/${issue.number}` };
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString('utf8');
    const url = new URL(request.url ?? '/', this.url);
    const method = request.method ?? 'GET';
    const send = (status: number, body?: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(body === undefined ? '' : JSON.stringify(body));
    };
    try {
      if (this.failWith) return send(this.failWith, { message: 'down' });
      await this.before?.(method, url.pathname);
      if (method !== 'GET' && !url.pathname.includes('access_token')) this.writes.push(`${method} ${url.pathname}`);
      const body = text ? JSON.parse(text) : {};
      this.route(method, url, body, request.headers.authorization?.replace('Bearer ', '') ?? '', send);
    } catch {
      send(500, { message: 'fake failed' });
    }
  }

  private isAppToken(token: string): boolean {
    const [header, payload, signature] = token.split('.');
    if (!header || !payload || !signature) return false;
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return (
      claims.iss === String(APP_ID) &&
      claims.exp - claims.iat <= 660 &&
      createVerify('RSA-SHA256')
        .update(`${header}.${payload}`)
        .verify(this.keys.publicKey, Buffer.from(signature, 'base64url'))
    );
  }

  private route(
    method: string,
    url: URL,
    // biome-ignore lint/suspicious/noExplicitAny: whatever the app sent.
    body: any,
    token: string,
    send: (status: number, body?: unknown) => void,
  ): unknown {
    const path = url.pathname;
    if (method === 'POST' && /^\/app-manifests\/[^/]+\/conversions$/.test(path)) {
      return send(201, {
        id: APP_ID,
        slug: APP_SLUG,
        name: 'Thrustq test',
        html_url: `https://github.com/apps/${APP_SLUG}`,
        owner: { login: 'acme' },
        client_id: 'Iv1.fake',
        client_secret: 'fake-client-secret',
        webhook_secret: this.webhookSecret,
        pem: this.privateKey,
      });
    }
    if (method === 'POST' && path === '/login/oauth/access_token') {
      return this.oauthCodes.has(body.code)
        ? send(200, { access_token: `user:${body.code}` })
        : send(200, { error: 'bad_verification_code' });
    }
    if (path === '/user') {
      const user = this.oauthCodes.get(token.replace('user:', ''));
      return user ? send(200, user) : send(401);
    }
    const all = [...this.repositories.values()];
    if (path === '/app/installations') {
      if (!this.isAppToken(token)) return send(401);
      return send(
        200,
        [...new Set(all.map((r) => r.installationId))].map((id) => ({
          id,
          account: { login: 'acme' },
          html_url: `https://github.com/settings/installations/${id}`,
        })),
      );
    }
    const installed = /^\/repos\/([^/]+\/[^/]+)\/installation$/.exec(path);
    if (installed) {
      if (!this.isAppToken(token)) return send(401);
      const found = all.find((r) => r.fullName === installed[1]);
      return found ? send(200, { id: found.installationId }) : send(404);
    }
    const tokens = /^\/app\/installations\/(\d+)\/access_tokens$/.exec(path);
    if (tokens) {
      if (!this.isAppToken(token)) return send(401);
      const installationId = Number(tokens[1]);
      const held = all.filter((r) => r.installationId === installationId);
      if (held.length === 0) return send(404);
      // Named by id, or by name without the owner.
      const named: string[] | undefined = body.repositories;
      const wanted: (number | undefined)[] | undefined =
        body.repository_ids ?? named?.map((name) => held.find((r) => r.fullName.split('/')[1] === name)?.id);
      if (wanted?.some((id) => !held.some((r) => r.id === id))) return send(422);
      return send(201, {
        token: `installation:${installationId}:${wanted?.join(',') ?? '*'}`,
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      });
    }

    const [kind, installationId, scope] = token.split(':');
    if (kind !== 'installation') return send(401);
    const reach = all.filter(
      (r) => r.installationId === Number(installationId) && (scope === '*' || scope?.split(',').includes(String(r.id))),
    );
    if (path === '/installation/repositories') {
      return send(200, { repositories: reach.map((r) => ({ id: r.id, full_name: r.fullName, private: r.private })) });
    }
    const match = /^\/repos\/([^/]+\/[^/]+)(\/.*)?$/.exec(path);
    const repository = reach.find((r) => r.fullName === match?.[1]);
    if (!match || !repository) return send(404);
    this.repositoryRoute(repository, method, match[2] ?? '', url, body, send);
  }

  private repositoryRoute(
    repository: FakeRepository,
    method: string,
    rest: string,
    url: URL,
    // biome-ignore lint/suspicious/noExplicitAny: whatever the app sent.
    body: any,
    send: (status: number, body?: unknown) => void,
  ): unknown {
    const touch = (item: { updated_at: string }) => {
      item.updated_at = new Date().toISOString();
    };
    const since = Date.parse(url.searchParams.get('since') ?? '') || 0;
    const issues = [...repository.issues.values()];
    const assignees = (logins: string[]) =>
      [...this.users.values()].filter((u) => logins.includes(u.login) && repository.assignable.has(u.login));

    if (rest === '') {
      return send(200, { id: repository.id, full_name: repository.fullName, private: repository.private });
    }
    if (rest === '/issues' && method === 'GET') {
      const creator = url.searchParams.get('creator');
      return send(
        200,
        issues
          .filter((i) => (!creator || i.user.login === creator) && Date.parse(i.updated_at) >= since)
          .map((i) => this.issueJson(repository, i)),
      );
    }
    if (rest === '/issues' && method === 'POST') {
      const issue = this.issue(repository, {
        user: BOT,
        title: body.title,
        body: body.body ?? '',
        labels: (body.labels ?? []).map((name: string) => ({ name })),
        assignees: assignees(body.assignees ?? []),
        author_association: 'NONE',
        performed_via_github_app: { id: APP_ID },
      });
      return send(201, this.issueJson(repository, issue));
    }
    if (rest === '/issues/comments' && method === 'GET') {
      return send(
        200,
        issues.flatMap((i) =>
          i.comments.filter((c) => Date.parse(c.updated_at) >= since).map((c) => this.commentJson(repository, i, c)),
        ),
      );
    }
    const onIssue = /^\/issues\/comments\/(\d+)$/.exec(rest);
    if (onIssue) {
      const id = Number(onIssue[1]);
      const found = issues.find((i) => i.comments.some((c) => c.id === id));
      const linkback = [...repository.linkbacks.values()].flat().find((c) => c.id === id);
      const comment = found?.comments.find((c) => c.id === id) ?? linkback;
      if (!comment) return send(404);
      if (method === 'DELETE') {
        if (found) found.comments = found.comments.filter((c) => c.id !== id);
        return send(204);
      }
      comment.body = body.body;
      touch(comment);
      return send(200, comment);
    }
    const onCommit = /^\/comments\/(\d+)$/.exec(rest);
    if (onCommit) {
      const comment = [...repository.linkbacks.values()].flat().find((c) => c.id === Number(onCommit[1]));
      if (!comment) return send(404);
      comment.body = body.body;
      return send(200, comment);
    }
    const commit = /^\/commits\/([0-9a-f]+)\/(comments|check-runs|status)$/.exec(rest);
    if (commit) {
      const [, sha = '', what] = commit;
      if (what === 'check-runs') return send(200, { check_runs: repository.checkRuns.get(sha) ?? [] });
      if (what === 'status') return send(200, { state: 'pending', total_count: 0 });
      return this.linkbackRoute(repository, sha, method, body, send);
    }
    const reviews = /^\/pulls\/(\d+)\/reviews$/.exec(rest);
    if (reviews) {
      return send(200, repository.reviews.get(Number(reviews[1])) ?? []);
    }

    const match = /^\/issues\/(\d+)(\/.*)?$/.exec(rest);
    if (!match) return send(404);
    const number = Number(match[1]);
    const issue = repository.issues.get(number);
    const tail = match[2] ?? '';
    // A pull request's conversation, which is not in `issues`.
    if (!issue && tail === '/comments') return this.linkbackRoute(repository, `pr-${number}`, method, body, send);
    if (!issue) return send(404);
    if (tail === '') {
      if (method === 'PATCH') {
        Object.assign(issue, {
          ...(body.title !== undefined && { title: body.title }),
          ...(body.body !== undefined && { body: body.body }),
          ...(body.state !== undefined && { state: body.state, state_reason: body.state_reason ?? null }),
        });
        touch(issue);
      }
      return send(200, this.issueJson(repository, issue));
    }
    if (tail === '/comments') {
      if (method === 'GET')
        return send(
          200,
          issue.comments.map((c) => this.commentJson(repository, issue, c)),
        );
      const comment = this.newComment(BOT, body.body, { id: APP_ID });
      issue.comments.push(comment);
      return send(201, this.commentJson(repository, issue, comment));
    }
    if (tail === '/labels' && method === 'POST') {
      for (const name of body.labels as string[]) {
        if (!issue.labels.some((l) => l.name === name)) issue.labels.push({ name });
      }
      touch(issue);
      return send(200, issue.labels);
    }
    const taken = /^\/labels\/(.+)$/.exec(tail);
    if (taken && method === 'DELETE') {
      const name = decodeURIComponent(taken[1] as string).toLowerCase();
      if (!issue.labels.some((l) => l.name.toLowerCase() === name)) return send(404);
      issue.labels = issue.labels.filter((l) => l.name.toLowerCase() !== name);
      touch(issue);
      return send(200, issue.labels);
    }
    if (tail === '/assignees') {
      const logins: string[] = body.assignees;
      issue.assignees =
        method === 'POST'
          ? [...issue.assignees, ...assignees(logins)]
          : issue.assignees.filter((a) => !logins.includes(a.login));
      touch(issue);
      return send(200, this.issueJson(repository, issue));
    }
    send(404);
  }

  private linkbackRoute(
    repository: FakeRepository,
    key: string,
    method: string,
    body: { body?: string },
    send: (status: number, body?: unknown) => void,
  ): unknown {
    const comments = repository.linkbacks.get(key) ?? [];
    if (method === 'GET') return send(200, comments);
    const comment = this.newComment(BOT, body.body ?? '', { id: APP_ID });
    repository.linkbacks.set(key, [...comments, comment]);
    send(201, comment);
  }
}
