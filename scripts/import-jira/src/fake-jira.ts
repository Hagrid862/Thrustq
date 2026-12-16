import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';

// A fake Jira Cloud server for the tests and for a run against a local stack. It speaks HTTP and answers the REST
// requests of this importer from the recorded answers in `fixtures/`; it knows the routes the importer calls
// (`myself`, `serverInfo`, `field`, `project/search`, `search/jql` and `issue/{key}/comment`) and serves what Jira would:
// the issues in recorded pages (limited to the projects the JQL names, `project in (…)` or `project = …`), the projects
// and the rest of the comments by `startAt` from `projects-<startAt>.json` and `comments-<key>-<startAt>.json`, a 401
// for a wrong email or token. It does not parse JQL beyond that. Never the real Jira.

export const FIXTURES = fileURLToPath(new URL('../fixtures/', import.meta.url));
/** What the fake server accepts. They are not an Atlassian account or token: an Atlassian API token starts with `ATATT`. */
export const FAKE_JIRA_EMAIL = 'importer@example.com';
export const FAKE_JIRA_TOKEN = 'FAKE-jira-token-for-tests-only-0000';

type Json = Record<string, unknown>;

export interface FakeJira {
  /** The address to put in `JIRA_URL`. */
  readonly url: string;
  /** Every request, in order: the method, the path with its query, and the JSON body of a POST. */
  readonly requests: { readonly method: string; readonly path: string; readonly body: Json }[];
  /** Answer the next `count` requests with Jira's rate limit answer (HTTP 429 and `Retry-After`). */
  rateLimit(count: number): void;
  close(): Promise<void>;
}

const read = (dir: string, name: string): unknown => {
  try {
    return JSON.parse(readFileSync(`${dir}${name}`, 'utf8')) as unknown;
  } catch {
    return null;
  }
};

const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The recorded pages of `search-1.json`, `search-2.json`…: a page is asked for with the `nextPageToken` of the one before. */
function loadPages(dir: string): Map<string | null, Json> {
  const pages = new Map<string | null, Json>();
  let token: string | null = null;
  for (let n = 1; ; n++) {
    const page = read(dir, `search-${n}.json`);
    if (!isRecord(page)) break;
    pages.set(token, page);
    token = typeof page.nextPageToken === 'string' ? page.nextPageToken : null;
  }
  return pages;
}

/** The project keys a JQL names: `project in ("A", "B")` or `project = A`; null when it names none. */
export function jqlProjects(jql: string): string[] | null {
  const list = /\bproject\s+in\s*\(([^)]*)\)/i.exec(jql);
  if (list?.[1] !== undefined) return list[1].split(',').map((entry) => entry.trim().replace(/^"|"$/g, ''));
  const one = /\bproject\s*=\s*"?([A-Za-z][A-Za-z0-9_]*)"?/i.exec(jql);
  return one?.[1] === undefined ? null : [one[1]];
}

function filterPage(page: Json, projects: string[] | null): Json {
  if (projects === null) return page;
  const wanted = projects.map((key) => key.toUpperCase());
  const issues = (Array.isArray(page.issues) ? page.issues : []).filter((issue) => {
    const fields = isRecord(issue) && isRecord(issue.fields) ? issue.fields : {};
    const project = isRecord(fields.project) ? String(fields.project.key) : '';
    return wanted.includes(project.toUpperCase());
  });
  return { ...page, issues };
}

export async function startFakeJira(
  options: { readonly dir?: string; readonly email?: string; readonly apiToken?: string; readonly port?: number } = {},
): Promise<FakeJira> {
  const dir = options.dir ?? FIXTURES;
  const expected = `Basic ${Buffer.from(`${options.email ?? FAKE_JIRA_EMAIL}:${options.apiToken ?? FAKE_JIRA_TOKEN}`).toString('base64')}`;
  const pages = loadPages(dir);
  const requests: FakeJira['requests'][number][] = [];
  let limited = 0;

  const body = (request: IncomingMessage): Promise<Json> =>
    new Promise((resolve) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        try {
          const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          resolve(isRecord(parsed) ? parsed : {});
        } catch {
          resolve({});
        }
      });
    });

  const server: Server = createServer(async (request, response) => {
    const send = (status: number, payload: unknown, headers: Record<string, string> = {}) => {
      response.writeHead(status, { 'content-type': 'application/json', ...headers });
      response.end(JSON.stringify(payload));
    };
    const input = await body(request);
    const url = new URL(request.url ?? '/', 'http://fake-jira.invalid');
    const method = request.method ?? 'GET';
    requests.push({ method, path: `${url.pathname}${url.search}`, body: input });
    if (request.headers.authorization !== expected) {
      return send(401, { message: 'Client must be authenticated to access this resource.', 'status-code': 401 });
    }
    if (limited > 0) {
      limited--;
      return send(429, { message: 'Rate limit exceeded.' }, { 'retry-after': '1' });
    }
    const startAt = Number(url.searchParams.get('startAt') ?? 0);
    if (method === 'GET' && url.pathname === '/rest/api/3/myself') return send(200, read(dir, 'myself.json') ?? {});
    if (method === 'GET' && url.pathname === '/rest/api/3/serverInfo')
      return send(200, read(dir, 'serverinfo.json') ?? {});
    if (method === 'GET' && url.pathname === '/rest/api/3/field') return send(200, read(dir, 'fields.json') ?? []);
    if (method === 'GET' && url.pathname === '/rest/api/3/project/search') {
      return send(
        200,
        read(dir, `projects-${startAt}.json`) ?? { startAt, maxResults: 50, total: 0, isLast: true, values: [] },
      );
    }
    if (method === 'POST' && url.pathname === '/rest/api/3/search/jql') {
      const token = typeof input.nextPageToken === 'string' ? input.nextPageToken : null;
      const page = pages.get(token);
      if (!page) return send(400, { errorMessages: ['The next page token is invalid.'], errors: {} });
      if (typeof input.jql !== 'string' || input.jql.trim() === '')
        return send(400, { errorMessages: ['Unbounded JQL queries are not allowed here.'], errors: {} });
      return send(200, filterPage(page, jqlProjects(input.jql)));
    }
    const comments = /^\/rest\/api\/3\/issue\/([^/]+)\/comment$/.exec(url.pathname);
    if (method === 'GET' && comments?.[1] !== undefined) {
      const key = decodeURIComponent(comments[1]);
      return send(
        200,
        read(dir, `comments-${key}-${startAt}.json`) ?? { startAt, maxResults: 100, total: 0, comments: [] },
      );
    }
    return send(404, { errorMessages: [`The fake Jira does not know ${method} ${url.pathname}`], errors: {} });
  });

  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    rateLimit: (count) => {
      limited = count;
    },
    close: () =>
      new Promise((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
