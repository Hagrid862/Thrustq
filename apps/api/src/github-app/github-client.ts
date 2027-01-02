import { createSign } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { z } from 'zod';
import { CONFIG, type Config } from '../config/config.js';
import { accessTokenSchema } from './github-api.js';

/** GitHub refused or did not answer. The message never holds a body, a header or a token. */
export class GithubError extends Error {
  constructor(
    readonly status: number,
    what: string,
    /** Set when the rate limit is used up: nothing is worth asking before then. */
    readonly retryAt: Date | null = null,
  ) {
    super(`GitHub answered ${status} for ${what}`);
    this.name = 'GithubError';
  }

  /** The thing asked about is gone, or the app may no longer see it. */
  get gone(): boolean {
    return this.status === 404 || this.status === 410;
  }
}

/** Who the app is to GitHub. */
export interface AppKey {
  readonly appId: number;
  readonly privateKey: string;
}

export interface GithubCall<S extends z.ZodType> {
  readonly schema: S;
  /** An installation token, a user token or the app's JWT. Left out only for the manifest's conversion. */
  readonly token?: string;
  readonly body?: unknown;
}

const TIMEOUT_MS = 10_000;
const PER_PAGE = 100;
/** A token is asked for again this long before GitHub stops taking it (it lasts an hour). */
const TOKEN_MARGIN_MS = 5 * 60_000;

/** A request as it is named in errors and logs: no query, and not the manifest's code, which buys the app's keys. */
const named = (method: string, path: string) =>
  `${method} ${(path.split('?')[0] ?? '').replace(/\/app-manifests\/[^/]+/, '/app-manifests/{code}')}`;

const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** The app's own short-lived token (RS256). The start is a minute back, for a server clock that runs ahead. */
export function appJwt(app: AppKey, now = Date.now()): string {
  const seconds = Math.floor(now / 1000);
  const signed = `${base64url({ alg: 'RS256', typ: 'JWT' })}.${base64url({ iat: seconds - 60, exp: seconds + 540, iss: String(app.appId) })}`;
  return `${signed}.${createSign('RSA-SHA256').update(signed).sign(app.privateKey).toString('base64url')}`;
}

function retryAt(response: Response): Date | null {
  if (response.status !== 403 && response.status !== 429) return null;
  const wait = Number(response.headers.get('retry-after'));
  if (wait > 0) return new Date(Date.now() + wait * 1000);
  if (response.headers.get('x-ratelimit-remaining') !== '0') return null;
  return new Date(Number(response.headers.get('x-ratelimit-reset')) * 1000 || Date.now() + 60_000);
}

/** Every request the GitHub App makes. Installation tokens are kept in memory only, never stored. */
@Injectable()
export class GithubClient {
  readonly apiUrl: string;
  readonly webUrl: string;
  private readonly tokens = new Map<string, { token: string; expiresAt: number }>();
  /** Installations GitHub told to wait, and until when. The limit is theirs, so nothing of theirs is asked before. */
  private readonly blocked = new Map<string, Date>();

  constructor(@Inject(CONFIG) config: Config) {
    this.apiUrl = config.GITHUB_API_URL;
    this.webUrl = config.GITHUB_WEB_URL;
  }

  /** A token of one installation, for one repository only when it is named: by its id, or as `owner/name`. */
  async installationToken(app: AppKey, installationId: number, repository?: number | string): Promise<string> {
    const key = `${app.appId}:${installationId}:${repository ?? '*'}`;
    const held = this.tokens.get(key);
    if (held && held.expiresAt - Date.now() > TOKEN_MARGIN_MS) return held.token;
    const made = await this.request('POST', `/app/installations/${installationId}/access_tokens`, {
      schema: accessTokenSchema,
      token: appJwt(app),
      ...(typeof repository === 'number' && { body: { repository_ids: [repository] } }),
      ...(typeof repository === 'string' && { body: { repositories: [repository.split('/').at(-1)] } }),
    });
    this.tokens.set(key, { token: made.token, expiresAt: Date.parse(made.expires_at) });
    return made.token;
  }

  /** Which installation a token is of, or `undefined` for the app's own and a person's. */
  private installationOf(token: string | undefined): string | undefined {
    for (const [key, held] of this.tokens) {
      if (held.token === token) return key.slice(0, key.lastIndexOf(':'));
    }
    return undefined;
  }

  /** Forgets the tokens of an app: it was removed, or an installation lost a repository. */
  forget(appId: number): void {
    for (const key of this.tokens.keys()) if (key.startsWith(`${appId}:`)) this.tokens.delete(key);
  }

  async request<S extends z.ZodType>(method: string, path: string, call: GithubCall<S>): Promise<z.output<S>> {
    const response = await this.send(method, new URL(`${this.apiUrl}${path}`), call);
    return this.read(response, method, path, call.schema);
  }

  /** Every item of a list, up to `pages` pages of a hundred. `pick` takes the list out of an answer that wraps it. */
  async list<S extends z.ZodType, T = z.output<S> extends (infer I)[] ? I : never>(
    path: string,
    call: GithubCall<S>,
    pages = 10,
    pick: (answer: z.output<S>) => T[] = (answer) => answer as T[],
  ): Promise<T[]> {
    const first = new URL(`${this.apiUrl}${path}`);
    first.searchParams.set('per_page', String(PER_PAGE));
    const items: T[] = [];
    let next: URL | null = first;
    for (let page = 0; next && page < pages; page++) {
      const response = await this.send('GET', next, call);
      items.push(...pick(await this.read(response, 'GET', path, call.schema)));
      const link = /<([^<>]+)>;\s*rel="next"/.exec(response.headers.get('link') ?? '')?.[1];
      // The token goes with every page, so only a page of the same server is followed.
      next = link && URL.parse(link)?.origin === first.origin ? new URL(link) : null;
    }
    return items;
  }

  /** A request to GitHub's website, for the sign-in that connects a member's account. */
  async web<S extends z.ZodType>(path: string, body: unknown, schema: S): Promise<z.output<S>> {
    const response = await this.send('POST', new URL(`${this.webUrl}${path}`), { schema, body });
    return this.read(response, 'POST', path, schema);
  }

  private async send(method: string, url: URL, call: GithubCall<z.ZodType>): Promise<Response> {
    const installation = this.installationOf(call.token);
    const until = installation ? this.blocked.get(installation) : undefined;
    if (until && until.getTime() > Date.now()) throw new GithubError(429, named(method, url.pathname), until);
    let response: Response;
    try {
      response = await fetch(url, {
        method,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          accept: 'application/json',
          'user-agent': 'Thrustq',
          'x-github-api-version': '2022-11-28',
          ...(call.token && { authorization: `Bearer ${call.token}` }),
          ...(call.body !== undefined && { 'content-type': 'application/json' }),
        },
        ...(call.body !== undefined && { body: JSON.stringify(call.body) }),
      });
    } catch {
      // The cause can quote the request; only that it failed is kept.
      throw new GithubError(0, named(method, url.pathname));
    }
    const wait = retryAt(response);
    if (wait && installation) this.blocked.set(installation, wait);
    return response;
  }

  private async read<S extends z.ZodType>(
    response: Response,
    method: string,
    path: string,
    schema: S,
  ): Promise<z.output<S>> {
    const what = named(method, path);
    if (!response.ok) {
      await response.body?.cancel();
      throw new GithubError(response.status, what, retryAt(response));
    }
    const text = await response.text();
    let json: unknown;
    try {
      json = text === '' ? null : JSON.parse(text);
    } catch {
      throw new GithubError(502, what);
    }
    const parsed = schema.safeParse(json);
    // Not the parser's message: it can quote the answer, which holds keys for a conversion or a token.
    if (!parsed.success) throw new GithubError(502, what);
    return parsed.data;
  }
}
