import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PreflightError } from '../../import-core/src/index.ts';
import {
  checkJiraEmail,
  checkJiraToken,
  discoverFields,
  JiraClient,
  JiraError,
  jiraTime,
  parseJiraUrl,
  readJira,
} from './jira.ts';
import { FAKE_JIRA_EMAIL, FAKE_JIRA_TOKEN, startFakeJira as start, type startFakeJira } from './test-support.ts';

// The reader against the fake Jira server, which serves the recorded fixtures in `fixtures/` over HTTP.

let fake: Awaited<ReturnType<typeof startFakeJira>>;
beforeAll(async () => {
  fake = await start();
});
afterAll(() => fake.close());

const client = (apiToken = FAKE_JIRA_TOKEN, sleeps: number[] = []) =>
  new JiraClient({
    baseUrl: fake.url,
    email: FAKE_JIRA_EMAIL,
    apiToken,
    sleep: async (ms) => void sleeps.push(ms),
  });
const everything = { projects: null, jql: null };

describe('reading the fixtures', () => {
  it('reads the site, every page of projects and issues, and the comments that did not come with the search', async () => {
    fake.requests.length = 0;
    const data = await readJira(client(), fake.url, everything);
    // The site is what Jira says about itself, not the address the person typed.
    expect(data.site).toEqual({ baseUrl: 'https://acme.atlassian.net', host: 'acme.atlassian.net', name: 'Acme Jira' });
    expect(data.projects.map((project) => project.key)).toEqual(['PLAT', 'MOB', 'OPS']);
    expect(data.issues.map((issue) => issue.key)).toEqual([
      'PLAT-1',
      'PLAT-2',
      'PLAT-3',
      'PLAT-4',
      'PLAT-5',
      'PLAT-6',
      'PLAT-7',
      'PLAT-8',
      'MOB-1',
      'MOB-2',
      'MOB-3',
      'MOB-4',
      'OPS-1',
    ]);
    const paths = fake.requests.map((request) => `${request.method} ${request.path.split('?')[0]}`);
    // Projects by startAt (two pages), issues by nextPageToken (two pages), the rest of the comments by startAt (two pages).
    expect(paths.filter((path) => path === 'GET /rest/api/3/project/search')).toHaveLength(2);
    expect(paths.filter((path) => path === 'POST /rest/api/3/search/jql')).toHaveLength(2);
    expect(paths.filter((path) => path === 'GET /rest/api/3/issue/PLAT-4/comment')).toHaveLength(3);
    expect(
      fake.requests.filter((request) => request.path.includes('/comment?')).map((request) => request.path),
    ).toEqual([
      '/rest/api/3/issue/PLAT-4/comment?startAt=0&maxResults=100&orderBy=created',
      '/rest/api/3/issue/PLAT-4/comment?startAt=2&maxResults=100&orderBy=created',
      '/rest/api/3/issue/PLAT-4/comment?startAt=4&maxResults=100&orderBy=created',
    ]);
    const search = fake.requests.filter((request) => request.method === 'POST');
    expect(search[0]?.body.jql).toBe('project in ("PLAT", "MOB", "OPS") ORDER BY created ASC');
    expect(search[0]?.body.nextPageToken).toBeUndefined();
    expect(search[1]?.body.nextPageToken).toBe('second-page');
    // The sprint, epic link and story point fields of this site were found by their schema, not by a fixed id.
    expect(search[0]?.body.fields).toEqual(
      expect.arrayContaining(['customfield_10020', 'customfield_10014', 'customfield_10016']),
    );
    const plat4 = data.issues.find((issue) => issue.key === 'PLAT-4');
    expect(plat4?.comments.map((comment) => comment.id)).toEqual(['10105', '10106', '10107', '10108', '10109']);
    expect(plat4?.comments.map((comment) => comment.author)).toEqual([
      'Ada Lovelace',
      'Grace Hopper',
      'Ada Lovelace',
      'Grace Hopper',
      'Ada Lovelace',
    ]);
  });

  it('stops at a page token that comes back, instead of asking for the same page for ever', async () => {
    fake.requests.length = 0;
    let searches = 0;
    // Everything but the search goes to the fake server; the search always says "there is more" with the same token.
    const repeating: typeof fetch = async (input, init) => {
      if (String(input).endsWith('/rest/api/3/search/jql') && init?.method === 'POST') {
        searches += 1;
        // Fail at once instead of looping, if the reader ever asks for the same page again and again.
        if (searches > 5) throw new Error('the reader asked for the same page again');
        return new Response(JSON.stringify({ issues: [], nextPageToken: 'same-page', isLast: false }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return fetch(input, init);
    };
    const stubborn = new JiraClient({
      baseUrl: fake.url,
      email: FAKE_JIRA_EMAIL,
      apiToken: FAKE_JIRA_TOKEN,
      fetch: repeating,
      sleep: async () => {},
    });
    const data = await readJira(stubborn, fake.url, everything);
    // The first search has no token and gets one; the second sends it and gets the same one back: that is the end.
    expect(searches).toBe(2);
    expect(data.issues).toEqual([]);
  });

  it('normalises an issue: status category, resolution, priority, people, parent, sprints, points, links, attachments', async () => {
    const data = await readJira(client(), fake.url, everything);
    const issue = (key: string) => data.issues.find((entry) => entry.key === key);
    expect(issue('PLAT-2')).toMatchObject({
      url: 'https://acme.atlassian.net/browse/PLAT-2',
      summary: 'Cache the install step',
      issueType: { name: 'Story', subtask: false },
      project: { key: 'PLAT', name: 'Platform' },
      status: { name: 'In Review', category: 'indeterminate' },
      resolution: null,
      priority: 'Medium',
      labels: ['ci', 'performance'],
      assignee: 'Grace Hopper',
      reporter: 'Ada Lovelace',
      parent: { key: 'PLAT-1', type: 'Epic' },
      storyPoints: 5,
      dueDate: '2026-12-20',
      sprints: [
        { name: 'Sprint 3', state: 'closed' },
        { name: 'Sprint 4', state: 'active' },
      ],
      links: [{ phrase: 'blocks', key: 'PLAT-4' }],
    });
    expect(issue('PLAT-3')).toMatchObject({
      issueType: { name: 'Sub-task', subtask: true },
      parent: { key: 'PLAT-2' },
    });
    // A link is read from the side this issue is on: PLAT-4 is blocked by PLAT-2, is duplicated by PLAT-6, relates to MOB-1.
    expect(issue('PLAT-4')?.links).toEqual([
      { phrase: 'is blocked by', key: 'PLAT-2' },
      { phrase: 'is duplicated by', key: 'PLAT-6' },
      { phrase: 'relates to', key: 'MOB-1' },
    ]);
    expect(issue('PLAT-4')?.description).toBeNull();
    expect(issue('PLAT-5')).toMatchObject({ resolution: "Won't Do", priority: 'Lowest', status: { category: 'done' } });
    expect(issue('PLAT-6')?.attachments).toBe(2);
    expect(issue('PLAT-7')).toMatchObject({
      epicLink: 'PLAT-1',
      parent: null,
      priority: 'Blocker',
      status: { category: 'undefined' },
    });
    expect(issue('PLAT-8')?.priority).toBeNull();
    expect(issue('MOB-2')).toMatchObject({ issueType: { name: 'Epic' }, project: { key: 'MOB' } });
    // The description stays the ADF document Jira sent.
    expect(issue('PLAT-2')?.description).toMatchObject({ type: 'doc', version: 1 });
  });

  it('reads one project, or the issues of a JQL query, and says when a project is not there', async () => {
    const mob = await readJira(client(), fake.url, { projects: ['mob'], jql: null });
    expect(mob.issues.map((issue) => issue.key)).toEqual(['MOB-1', 'MOB-2', 'MOB-3', 'MOB-4']);
    expect(mob.projects).toHaveLength(3);
    fake.requests.length = 0;
    const jql = await readJira(client(), fake.url, { projects: null, jql: 'project = OPS AND created >= 2026-01-01' });
    expect(jql.issues.map((issue) => issue.key)).toEqual(['OPS-1']);
    expect(fake.requests.find((request) => request.method === 'POST')?.body.jql).toBe(
      'project = OPS AND created >= 2026-01-01',
    );
    await expect(readJira(client(), fake.url, { projects: ['NOPE', 'PLAT'], jql: null })).rejects.toThrow(
      /no Jira project with the key NOPE \(projects the account can see: PLAT, MOB, OPS\)/,
    );
  });

  it('refuses a site that is not Jira Cloud', async () => {
    const dir = await import('node:fs').then((fs) => {
      const target = fs.mkdtempSync(`${fs.realpathSync(process.env.TMPDIR ?? '/tmp')}/import-jira-info-`);
      fs.cpSync(new URL('../fixtures/', import.meta.url), target, { recursive: true });
      fs.writeFileSync(
        `${target}/serverinfo.json`,
        JSON.stringify({ baseUrl: 'https://jira.example.com', deploymentType: 'Server' }),
      );
      return target;
    });
    const other = await start({ dir: `${dir}/` });
    try {
      const probe = new JiraClient({ baseUrl: other.url, email: FAKE_JIRA_EMAIL, apiToken: FAKE_JIRA_TOKEN });
      await expect(readJira(probe, other.url, everything)).rejects.toThrow(PreflightError);
      await expect(readJira(probe, other.url, everything)).rejects.toThrow(/not a Jira Cloud site/);
    } finally {
      await other.close();
    }
  });
});

describe('the client', () => {
  it('sends the email and the token as Basic authentication, and never in the message of an error', async () => {
    const wrong = client('FAKE-another-token-0123456789');
    const error = await readJira(wrong, fake.url, everything).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(JiraError);
    expect((error as JiraError).status).toBe(401);
    expect((error as JiraError).message).toContain('Client must be authenticated');
    expect((error as JiraError).message).not.toContain('another-token');
    expect((error as JiraError).message).not.toContain(FAKE_JIRA_EMAIL);
  });

  it('scrubs the token, the email and the encoded pair from any text', () => {
    const jira = client();
    const encoded = Buffer.from(`${FAKE_JIRA_EMAIL}:${FAKE_JIRA_TOKEN}`).toString('base64');
    const text = jira.scrub(`a ${FAKE_JIRA_TOKEN} b ${FAKE_JIRA_EMAIL} c Basic ${encoded}`);
    expect(text).not.toContain(FAKE_JIRA_TOKEN);
    expect(text).not.toContain(FAKE_JIRA_EMAIL);
    expect(text).not.toContain(encoded);
  });

  it('waits and tries again on a rate limit, as long as Jira says', async () => {
    const sleeps: number[] = [];
    fake.rateLimit(2);
    const data = await readJira(client(FAKE_JIRA_TOKEN, sleeps), fake.url, { projects: ['OPS'], jql: null });
    expect(data.issues).toHaveLength(1);
    // Retry-After is 1 second, plus a little.
    expect(sleeps.slice(0, 2)).toEqual([1250, 1250]);
  });

  it('says what Jira says when it refuses a query, and where', async () => {
    const error = await readJira(client(), fake.url, { projects: null, jql: ' ' }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(JiraError);
    expect((error as JiraError).status).toBe(400);
    expect((error as JiraError).message).toBe(
      'Jira 400: /rest/api/3/search/jql: Unbounded JQL queries are not allowed here.',
    );
  });
});

describe('the checks of what the person gives', () => {
  it('takes only the address of a site: https, or http for this machine', () => {
    expect(parseJiraUrl('https://acme.atlassian.net')).toBe('https://acme.atlassian.net');
    expect(parseJiraUrl('https://acme.atlassian.net/')).toBe('https://acme.atlassian.net');
    expect(parseJiraUrl('http://127.0.0.1:4411')).toBe('http://127.0.0.1:4411');
    expect(() => parseJiraUrl(undefined)).toThrow(/JIRA_URL is not set/);
    expect(() => parseJiraUrl('acme.atlassian.net')).toThrow(/not an address/);
    expect(() => parseJiraUrl('http://acme.atlassian.net')).toThrow(/must be https/);
    expect(() => parseJiraUrl('https://acme.atlassian.net/jira')).toThrow(/site only/);
    expect(() => parseJiraUrl('https://user:pass@acme.atlassian.net')).toThrow(/site only/);
  });

  it('checks the email and the token without echoing them', () => {
    expect(checkJiraEmail('ada@example.com')).toBe('ada@example.com');
    expect(() => checkJiraEmail(undefined)).toThrow(/JIRA_EMAIL is not set/);
    expect(() => checkJiraEmail('ada:secret@example.com')).toThrow(/email/);
    expect(checkJiraToken(FAKE_JIRA_TOKEN)).toBe(FAKE_JIRA_TOKEN);
    expect(() => checkJiraToken(undefined)).toThrow(/JIRA_API_TOKEN is not set/);
    const odd = (() => {
      try {
        checkJiraToken('two words');
      } catch (error) {
        return (error as Error).message;
      }
      return '';
    })();
    expect(odd).toContain('does not look like');
    expect(odd).not.toContain('two words');
  });
});

describe('small rules', () => {
  it('reads the time Jira writes, with an offset that has no colon', () => {
    expect(jiraTime('2026-11-02T09:15:21.482+0100')).toBe(Date.parse('2026-11-02T08:15:21.482Z'));
    expect(jiraTime('2026-11-02T09:15:21.482Z')).toBe(Date.parse('2026-11-02T09:15:21.482Z'));
    expect(jiraTime('not a time')).toBe(0);
  });

  it('finds the sprint, epic link and story point fields by schema and name', () => {
    expect(
      discoverFields([
        { id: 'customfield_10001', name: 'Story Points', schema: { type: 'number', custom: 'x:float' } },
        { id: 'customfield_10002', name: 'Story Points', schema: { type: 'string' } },
        {
          id: 'customfield_10003',
          name: 'Sprint',
          schema: { type: 'array', custom: 'com.pyxis.greenhopper.jira:gh-sprint' },
        },
        {
          id: 'customfield_10004',
          name: 'Epic Link',
          schema: { type: 'any', custom: 'com.pyxis.greenhopper.jira:gh-epic-link' },
        },
      ]),
    ).toEqual({ sprint: 'customfield_10003', epicLink: 'customfield_10004', storyPoints: 'customfield_10001' });
    expect(discoverFields('nonsense')).toEqual({ sprint: null, epicLink: null, storyPoints: null });
  });
});

// The fake server, with the answers of some routes changed on the way: what the recorded fixtures cannot do by
// themselves.
function altered(path: RegExp, change: (response: Response, url: URL, call: number) => Promise<Response> | Response) {
  let calls = 0;
  const fetcher: typeof fetch = async (input, init) => {
    const response = await fetch(input, init);
    const url = new URL(String(input));
    return path.test(url.pathname) ? change(response, url, ++calls) : response;
  };
  return new JiraClient({
    baseUrl: fake.url,
    email: FAKE_JIRA_EMAIL,
    apiToken: FAKE_JIRA_TOKEN,
    fetch: fetcher,
    sleep: async () => {},
  });
}

const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
/** A connection that breaks while the answer comes. */
const broken = () =>
  new Response(new ReadableStream({ start: (controller) => controller.error(new TypeError('terminated')) }), {
    status: 200,
  });
const refs = (entries: readonly { ref: string }[]) => entries.map((entry) => entry.ref);

describe('the comments of the search', () => {
  it.each([
    ['says how many there are', 5],
    ['does not say how many there are', undefined],
  ])('are all read from the first when their page starts later and %s', async (_name, total) => {
    const all = ['1', '2', '3', '4', '5'].map((id) => ({ id, created: `2026-11-0${id}T09:00:00.000+0000` }));
    const reader = altered(/search\/jql$|PLAT-2\/comment$/, async (response, url) => {
      if (url.pathname.endsWith('/comment')) {
        const from = Number(url.searchParams.get('startAt'));
        // The second page gives the last of the first again.
        const pages = [all.slice(0, 2), all.slice(1, 3), all.slice(3)];
        return answer({ startAt: from, total: 6, comments: pages[from / 2] ?? [] });
      }
      const page = (await response.json()) as { issues: { key: string; fields: { comment: unknown } }[] };
      const plat2 = page.issues.find((issue) => issue.key === 'PLAT-2');
      // The newest two, as if the search gave the last page of the comments.
      if (plat2) plat2.fields.comment = { startAt: 3, maxResults: 2, total, comments: all.slice(3) };
      return answer(page);
    });
    const data = await readJira(reader, fake.url, everything);
    const plat2 = data.issues.find((issue) => issue.key === 'PLAT-2');
    expect(plat2?.comments.map((comment) => comment.id)).toEqual(['1', '2', '3', '4', '5']);
  });
});

describe('what cannot be read', () => {
  it('asks again when the connection breaks while the answer comes', async () => {
    const reader = altered(/search\/jql$/, (response, _url, call) => (call === 1 ? broken() : response));
    expect((await readJira(reader, fake.url, everything)).issues).toHaveLength(13);
  });

  it.each([
    ['answer 404', () => answer({ errorMessages: ['Issue does not exist or you do not have permission.'] }, 404)],
    ['answer 500 every time', () => answer({}, 500)],
    ['never arrive', broken],
  ])('leaves out the one issue whose comments %s, and reads the rest', async (_name, failure) => {
    const data = await readJira(altered(/PLAT-4\/comment$/, failure), fake.url, everything);
    expect(refs(data.unreadable)).toEqual(['PLAT-4']);
    expect(data.unreadable[0]?.message).toContain('/rest/api/3/issue/PLAT-4/comment');
    expect(data.issues).toHaveLength(12);
  });

  it.each([
    ['PLAT-2', null, /PLAT-2\/comment$/],
    ['PLAT-3', 'PLAT-2', /PLAT-3\/comment$/],
  ])('keeps the parent of %s when it is left out', async (key, parentRef, route) => {
    const reader = altered(new RegExp(`search/jql$|${route.source}`), async (response, url) => {
      if (url.pathname.endsWith('/comment')) return answer({}, 404);
      const page = (await response.json()) as { issues: { key: string; fields: { comment: { total: number } } }[] };
      const found = page.issues.find((issue) => issue.key === key);
      if (found) found.fields.comment.total = 10;
      return answer(page);
    });
    const data = await readJira(reader, fake.url, everything);
    expect(data.unreadable).toEqual([{ ref: key, message: expect.stringContaining(`${key}/comment`), parentRef }]);
    expect(data.issues).toHaveLength(12);
  });

  it('reports an issue of the search that has no key', async () => {
    const reader = altered(/search\/jql$/, async (response) => {
      const page = (await response.json()) as { issues: unknown[] };
      return answer({ ...page, issues: [{ id: '999' }, ...page.issues] });
    });
    const data = await readJira(reader, fake.url, { projects: ['OPS'], jql: null });
    expect(refs(data.unreadable)).toContain('an issue with no key (id 999)');
    expect(data.issues).toHaveLength(1);
  });

  it.each([401, 429])('stops at a %i, which says nothing about one issue', async (status) => {
    const reader = altered(/PLAT-4\/comment$/, () => answer({}, status));
    await expect(readJira(reader, fake.url, everything)).rejects.toThrow(new RegExp(`Jira ${status}`));
  });
});
