import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';

// A fake Linear server for the tests and for a run against a local stack. It speaks HTTP and answers the GraphQL
// requests of this importer from the recorded answers in `fixtures/`; it does not parse GraphQL, it knows the three
// operations the importer sends (`Workspace`, `Issues`, `IssueRefs`, `IssueOne`, `IssuePlace`, `IssueMore_<connection>`)
// by their `operationName`, and
// serves what Linear would: the issues in recorded pages (filtered by team, as the `filter` variable asks), the rest
// of a connection from `more-<identifier>-<connection>.json`, a 401 for a wrong key. Never the real Linear.

export const FIXTURES = fileURLToPath(new URL('../fixtures/', import.meta.url));
/** The key the fake server accepts. It has the shape of a personal API key and is not one. */
export const FAKE_LINEAR_KEY = 'lin_api_FAKEFAKEFAKEFAKEFAKE00';

type Json = Record<string, unknown>;

/** The fields of an `Issue` that Linear's schema lets be null, of those the importer asks for. */
const NULLABLE = new Set(['assignee', 'creator', 'cycle', 'parent', 'project', 'trashed']);
/** What `IssueRefs` asks for. */
const REF_FIELDS = ['id', 'identifier', 'trashed', 'parent', 'project'];
/** What `IssuePlace` asks for. */
const PLACE_FIELDS = ['team', 'project', 'parent'];

export interface FakeLinear {
  /** The address to put in `LINEAR_API_URL`. */
  readonly url: string;
  /** Every request, in order. */
  readonly requests: { readonly operationName: string; readonly variables: Json }[];
  /** Answer the next `count` requests with Linear's rate limit error (HTTP 400, code `RATELIMITED`). */
  rateLimit(count: number): void;
  /**
   * From now on `field` of the issue cannot be read. As Linear does, a field that may be null is answered as null, and
   * an error on any other takes the whole `data` of the answer with it. `heal` ends it.
   */
  fail(identifier: string, field: string): void;
  heal(): void;
  close(): Promise<void>;
}

const read = (dir: string, name: string): Json | null => {
  try {
    return JSON.parse(readFileSync(`${dir}${name}`, 'utf8')) as Json;
  } catch {
    return null;
  }
};

const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The recorded pages of `issues-1.json`, `issues-2.json`…: a page is asked for with the end cursor of the one before. */
function loadPages(dir: string): Map<string | null, Json> {
  const pages = new Map<string | null, Json>();
  let cursor: string | null = null;
  for (let n = 1; ; n++) {
    const page = read(dir, `issues-${n}.json`);
    if (!page) break;
    pages.set(cursor, page);
    const data = isRecord(page.data) ? page.data : {};
    const issues = isRecord(data.issues) ? data.issues : {};
    const info = isRecord(issues.pageInfo) ? issues.pageInfo : {};
    cursor = typeof info.endCursor === 'string' ? info.endCursor : null;
  }
  return pages;
}

function wantedTeams(variables: Json): string[] | null {
  const filter = isRecord(variables.filter) ? variables.filter : {};
  const team = isRecord(filter.team) ? filter.team : null;
  const key = team && isRecord(team.key) ? team.key : null;
  return key && Array.isArray(key.in) ? key.in.map(String) : null;
}

function filterPage(page: Json, teams: string[] | null): Json {
  if (teams === null) return page;
  const data = page.data as Json;
  const issues = data.issues as Json;
  const nodes = (issues.nodes as Json[]).filter((node) => teams.includes(String((node.team as Json).key)));
  return { data: { ...data, issues: { ...issues, nodes } } };
}

const nodesOf = (page: Json): Json[] => ((page.data as Json).issues as Json).nodes as Json[];

/** The answer for some issues (`at` gives the path of each), with the fields that fail. */
function failing(
  nodes: readonly Json[],
  broken: ReadonlyMap<string, string>,
  asked: ((field: string) => boolean) | null,
  at: (index: number) => (string | number)[],
): { nodes: Json[]; errors: Json[]; nulled: boolean } {
  const errors: Json[] = [];
  let nulled = false;
  const changed = nodes.map((node, index) => {
    const field = broken.get(String(node.identifier));
    if (field === undefined || (asked && !asked(field))) return node;
    errors.push({ message: 'Entity not found', path: [...at(index), field] });
    if (!NULLABLE.has(field)) nulled = true;
    return { ...node, [field]: null };
  });
  return { nodes: changed, errors, nulled };
}

function issuesAnswer(page: Json, broken: ReadonlyMap<string, string>, refs: boolean): Json {
  const data = page.data as Json;
  const issues = data.issues as Json;
  const asked = refs ? (field: string) => REF_FIELDS.includes(field) : null;
  const answer = failing(nodesOf(page), broken, asked, (index) => ['issues', 'nodes', index]);
  const nodes = refs
    ? answer.nodes.map((node) => Object.fromEntries(REF_FIELDS.map((field) => [field, node[field]])))
    : answer.nodes;
  if (answer.errors.length === 0) return { data: { ...data, issues: { ...issues, nodes } } };
  return { data: answer.nulled ? null : { ...data, issues: { ...issues, nodes } }, errors: answer.errors };
}

function oneAnswer(
  pages: Iterable<Json>,
  broken: ReadonlyMap<string, string>,
  identifier: string,
  asked: ((field: string) => boolean) | null = null,
): Json {
  const node = [...pages].flatMap(nodesOf).find((entry) => entry.identifier === identifier);
  if (!node) return { data: null, errors: [{ message: 'Entity not found: Issue', path: ['issue'] }] };
  const answer = failing([node], broken, asked, () => ['issue']);
  if (answer.errors.length === 0) return { data: { issue: node } };
  return { data: answer.nulled ? null : { issue: answer.nodes[0] }, errors: answer.errors };
}

export async function startFakeLinear(
  options: { readonly dir?: string; readonly apiKey?: string; readonly port?: number } = {},
): Promise<FakeLinear> {
  const dir = options.dir ?? FIXTURES;
  const apiKey = options.apiKey ?? FAKE_LINEAR_KEY;
  const pages = loadPages(dir);
  const requests: FakeLinear['requests'][number][] = [];
  let limited = 0;
  const broken = new Map<string, string>();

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
    const operationName = typeof input.operationName === 'string' ? input.operationName : '';
    const variables = isRecord(input.variables) ? input.variables : {};
    requests.push({ operationName, variables });
    if (request.headers.authorization !== apiKey) {
      return send(401, {
        errors: [
          { message: 'Authentication required, not authenticated', extensions: { code: 'AUTHENTICATION_ERROR' } },
        ],
      });
    }
    if (limited > 0) {
      limited--;
      return send(
        400,
        { errors: [{ message: 'Rate limit exceeded', extensions: { code: 'RATELIMITED' } }] },
        { 'retry-after': '1' },
      );
    }
    if (operationName === 'Workspace') return send(200, read(dir, 'workspace.json') ?? { data: {} });
    if (operationName === 'Issues' || operationName === 'IssueRefs') {
      const after = typeof variables.after === 'string' ? variables.after : null;
      const page = pages.get(after);
      return page
        ? send(200, issuesAnswer(filterPage(page, wantedTeams(variables)), broken, operationName === 'IssueRefs'))
        : send(200, { errors: [{ message: 'Invalid cursor' }] });
    }
    if (operationName === 'IssueOne') return send(200, oneAnswer(pages.values(), broken, String(variables.id)));
    if (operationName === 'IssuePlace') {
      const asked = (field: string) => PLACE_FIELDS.includes(field);
      // `place-<identifier>.json`: an issue the list does not have, such as a parent in a team the key only reads by id.
      const recorded = read(dir, `place-${String(variables.id)}.json`);
      return send(200, recorded ?? oneAnswer(pages.values(), broken, String(variables.id), asked));
    }
    const more = /^IssueMore_(comments|labels|relations|inverseRelations)$/.exec(operationName);
    if (more) {
      const kind = more[1] as string;
      if (broken.get(String(variables.id)) === kind) {
        return send(200, { data: null, errors: [{ message: 'Entity not found', path: ['issue', kind] }] });
      }
      const recorded = read(dir, `more-${String(variables.id)}-${kind}.json`);
      return send(
        200,
        recorded ?? { data: { issue: { [kind]: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } } },
      );
    }
    return send(200, { errors: [{ message: `The fake Linear does not know the operation "${operationName}"` }] });
  });

  await new Promise<void>((resolve) => server.listen(options.port ?? 0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/graphql`,
    requests,
    rateLimit: (count) => {
      limited = count;
    },
    fail: (identifier, field) => {
      broken.set(identifier, field);
    },
    heal: () => broken.clear(),
    close: () =>
      new Promise((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
