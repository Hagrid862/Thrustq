import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Mapping } from '../../import-core/src/index.ts';
import {
  checkLinearKey,
  LINEAR_API_URL,
  LinearClient,
  LinearError,
  parseLinearUrl,
  readLinear,
  withOutsidePlaces,
} from './linear.ts';
import { outsideParents } from './source.ts';
import { FAKE_LINEAR_KEY, startFakeLinear as start, type startFakeLinear } from './test-support.ts';

// The reader against the fake Linear server, which serves the recorded fixtures in `fixtures/` over HTTP.

let fake: Awaited<ReturnType<typeof startFakeLinear>>;
beforeAll(async () => {
  fake = await start();
});
afterAll(() => fake.close());

const client = (apiKey = FAKE_LINEAR_KEY, sleeps: number[] = []) =>
  new LinearClient({ url: fake.url, apiKey, sleep: async (ms) => void sleeps.push(ms) });

describe('reading the fixtures', () => {
  it('reads the workspace, every page of issues, and the comments that did not fit the first page', async () => {
    fake.requests.length = 0;
    const data = await readLinear(client(), null);
    expect(data.organization).toEqual({ name: 'Acme', urlKey: 'acme' });
    expect(data.teams.map((team) => team.key)).toEqual(['ENG', 'MOB']);
    expect(data.issues.map((issue) => issue.identifier)).toEqual([
      'ENG-1',
      'ENG-2',
      'ENG-3',
      'ENG-4',
      'ENG-5',
      'ENG-6',
      'ENG-7',
      'MOB-1',
      'MOB-2',
    ]);
    const operations = fake.requests.map((request) => request.operationName);
    expect(operations.filter((name) => name === 'Issues')).toHaveLength(2);
    expect(operations).toContain('IssueMore_comments');
    const eng4 = data.issues.find((issue) => issue.identifier === 'ENG-4');
    expect(eng4?.comments.map((comment) => comment.author)).toEqual([
      'Grace Hopper',
      'Ada Lovelace',
      'Support (Intercom)',
    ]);
  });

  it('normalises an issue: state, project, cycle, people, labels with their group, comments with bots and replies', async () => {
    const data = await readLinear(client(), null);
    const one = data.issues.find((issue) => issue.identifier === 'ENG-1');
    expect(one).toMatchObject({
      title: 'Set up the build pipeline',
      priority: 2,
      estimate: 5,
      state: { name: 'Done', type: 'completed' },
      team: { key: 'ENG', name: 'Engineering', private: false },
      project: 'Platform',
      cycle: { number: 3, name: null },
      assignee: 'Ada Lovelace',
      parentIdentifier: null,
      completedAt: '2026-12-04T16:00:00.000Z',
    });
    expect(one?.labels).toEqual([{ name: 'Infra', color: '#26b5ce', group: null }]);
    expect(one?.comments.map((comment) => [comment.author, comment.parentId !== null])).toEqual([
      ['Ada Lovelace', false],
      ['Grace Hopper', true],
      ['Release bot', false],
    ]);
    const two = data.issues.find((issue) => issue.identifier === 'ENG-2');
    expect(two?.labels.find((label) => label.name === 'Bug')?.group).toBe('Type');
    expect(two?.parentIdentifier).toBe('ENG-1');
    expect(two?.dueDate).toBe('2026-12-20');
    const seven = data.issues.find((issue) => issue.identifier === 'ENG-7');
    expect(seven).toMatchObject({ description: '', creator: null, parentIdentifier: 'OPS-9' });
    expect(data.issues.find((issue) => issue.identifier === 'MOB-2')?.archivedAt).toBe('2026-12-10T10:00:00.000Z');
  });

  it('reads a relation from both ends: what this issue blocks, what blocks it, duplicates', async () => {
    const data = await readLinear(client(), null);
    const relations = (identifier: string) => data.issues.find((issue) => issue.identifier === identifier)?.relations;
    expect(relations('ENG-1')).toEqual([{ type: 'blocks', identifier: 'ENG-4' }]);
    expect(relations('ENG-4')).toEqual([{ type: 'blocked_by', identifier: 'ENG-1' }]);
    expect(relations('ENG-3')).toEqual([{ type: 'duplicate_of', identifier: 'ENG-2' }]);
    expect(relations('ENG-2')).toEqual([{ type: 'duplicated_by', identifier: 'ENG-3' }]);
    expect(relations('ENG-5')).toEqual([{ type: 'related', identifier: 'MOB-1' }]);
    expect(relations('MOB-1')).toEqual([{ type: 'related', identifier: 'ENG-5' }]);
  });

  it('asks for one team only, in any case, and refuses a team that is not there', async () => {
    const data = await readLinear(client(), ['mob']);
    expect(data.issues.map((issue) => issue.identifier)).toEqual(['MOB-1', 'MOB-2']);
    await expect(readLinear(client(), ['ENG', 'NOPE'])).rejects.toThrow(/no Linear team with the key NOPE .*ENG, MOB/);
  });
});

describe('a parent that is not in the list', () => {
  // MOB-2 is made a sub-issue of ENG-1, which `--team MOB` does not list.
  const underEng1: typeof fetch = async (input, init) => {
    const response = await fetch(input, init);
    const { operationName } = JSON.parse(String(init?.body)) as { operationName: string };
    if (operationName !== 'Issues') return response;
    const answer = (await response.json()) as {
      data: { issues: { nodes: { identifier: string; parent: unknown }[] } };
    };
    for (const node of answer.data.issues.nodes) if (node.identifier === 'MOB-2') node.parent = { identifier: 'ENG-1' };
    return new Response(JSON.stringify(answer), { status: 200 });
  };
  // MOB is not mapped here, so where ENG-1 is decides where MOB-2 goes.
  const UNDER: Mapping = { triageTeam: 'Core', projects: { Platform: 'API' } };
  const read = async (mapping: Mapping = UNDER, fetcher: typeof fetch = underEng1) => {
    const linear = new LinearClient({ url: fake.url, apiKey: FAKE_LINEAR_KEY, fetch: fetcher, sleep: async () => {} });
    return withOutsidePlaces(linear, await readLinear(linear, ['MOB']), (data) => outsideParents(data, mapping));
  };
  const asked = () => fake.requests.filter((entry) => entry.operationName === 'IssuePlace');

  it('has its place read, and nothing else of it', async () => {
    const data = await read();
    expect(data.issues.map((issue) => issue.identifier)).toEqual(['MOB-1', 'MOB-2']);
    expect(data.outsidePlaces).toEqual([
      { identifier: 'ENG-1', parentIdentifier: null, project: 'Platform', team: { key: 'ENG', name: 'Engineering' } },
    ]);
  });

  it('is marked as read in part when a field of it cannot be read', async () => {
    fake.fail('ENG-1', 'project');
    try {
      expect((await read()).outsidePlaces).toMatchObject([{ identifier: 'ENG-1', project: null, partlyRead: true }]);
    } finally {
      fake.heal();
    }
  });

  it('is left unknown when it cannot be read at all', async () => {
    fake.fail('ENG-1', 'team');
    try {
      expect((await read()).outsidePlaces).toEqual([]);
    } finally {
      fake.heal();
    }
  });

  it('is not asked for when the mapping of the sub-issue decides where it goes', async () => {
    fake.requests.length = 0;
    const data = await read({ triageTeam: 'Core', projects: { MOB: 'API' } });
    expect(data.outsidePlaces).toEqual([]);
    expect(asked()).toEqual([]);
  });

  it('is left unknown when Linear refuses it with HTTP 403, and the run goes on', async () => {
    const refused: typeof fetch = async (input, init) => {
      const { operationName } = JSON.parse(String(init?.body)) as { operationName: string };
      if (operationName !== 'IssuePlace') return underEng1(input, init);
      return new Response(JSON.stringify({ errors: [{ message: 'Forbidden' }] }), { status: 403 });
    };
    const data = await read(UNDER, refused);
    expect(data.issues).toHaveLength(2);
    expect(data.outsidePlaces).toEqual([]);
  });
});

describe('the client', () => {
  it('sends the key as it is, without Bearer, and a wrong key is an error that does not print it', async () => {
    const wrong = 'lin_api_wrongwrongwrongwrongwrongwrongwrong1';
    const error = await readLinear(client(wrong), null).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LinearError);
    expect((error as LinearError).status).toBe(401);
    expect((error as Error).message).not.toContain(wrong);
    // A key with Bearer in front is not what Linear takes for a personal key.
    await expect(readLinear(client(`Bearer ${FAKE_LINEAR_KEY}`), null)).rejects.toThrow(/401/);
  });

  it('waits and tries again when Linear says the rate limit is reached', async () => {
    const sleeps: number[] = [];
    fake.rateLimit(2);
    const data = await readLinear(client(FAKE_LINEAR_KEY, sleeps), ['MOB']);
    expect(data.issues).toHaveLength(2);
    // Retry-After is 1 second.
    expect(sleeps).toEqual([1250, 1250]);
  });

  it('stops after a few rate limits in a row instead of waiting for ever', async () => {
    fake.rateLimit(100);
    await expect(readLinear(client(), null)).rejects.toThrow(/Rate limit exceeded/);
    fake.rateLimit(0);
  });

  it('scrubs the key from a message', () => {
    expect(client().scrub(`oops ${FAKE_LINEAR_KEY} oops`)).toBe('oops lin_api_… oops');
  });
});

describe('the settings', () => {
  it('takes only a key that looks like a personal API key', () => {
    expect(checkLinearKey(FAKE_LINEAR_KEY)).toBe(FAKE_LINEAR_KEY);
    expect(() => checkLinearKey(undefined)).toThrow(/LINEAR_API_KEY is not set/);
    expect(() => checkLinearKey('nope')).toThrow(/does not look like/);
  });

  it('talks to Linear over https, and to http only on this machine', () => {
    expect(parseLinearUrl(undefined)).toBe(LINEAR_API_URL);
    expect(parseLinearUrl('http://127.0.0.1:4410/graphql')).toBe('http://127.0.0.1:4410/graphql');
    expect(() => parseLinearUrl('http://linear.example.com/graphql')).toThrow(/must be https/);
    expect(() => parseLinearUrl('not a url')).toThrow(/not an address/);
  });
});

// The fake server's answers to one operation, changed on the way: what the recorded fixtures cannot do by themselves.
type Node = {
  identifier?: string;
  trashed?: boolean;
  comments: { nodes: { externalUser: { name: string } }[] };
};
type Answer = {
  data: { issues: { nodes: (Node | null)[] }; issue: { comments: Node['comments'] } | null };
  errors?: unknown[];
};
function altered(operationName: string, change: (answer: Answer, call: number) => Response | Answer) {
  const sent: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const response = await fetch(input, init);
    const request = JSON.parse(String(init?.body)) as { operationName: string; query: string };
    if (request.operationName !== operationName) return response;
    sent.push(request.query);
    const changed = change((await response.json()) as Answer, sent.length);
    return changed instanceof Response ? changed : new Response(JSON.stringify(changed), { status: 200 });
  };
  return {
    sent,
    client: new LinearClient({ url: fake.url, apiKey: FAKE_LINEAR_KEY, fetch: fetcher, sleep: async () => {} }),
  };
}

const nodeAt = (answer: Answer, identifier: string): number =>
  answer.data.issues.nodes.findIndex((node) => node?.identifier === identifier);
/** An error about one field of one issue, in a page that has it. */
const failField = (answer: Answer, identifier: string, field: string): Answer => {
  const index = nodeAt(answer, identifier);
  if (index < 0) return answer;
  // Only for a field that may be null: the others take `data` with them (`fake.fail`).
  Object.assign(answer.data.issues.nodes[index] ?? {}, { [field]: null });
  return { ...answer, errors: [{ message: 'Entity not found', path: ['issues', 'nodes', index, field] }] };
};
const refs = (entries: readonly { ref: string }[]) => entries.map((entry) => entry.ref);
/** A connection that breaks while the answer comes. */
const broken = () =>
  new Response(new ReadableStream({ start: (controller) => controller.error(new TypeError('terminated')) }), {
    status: 200,
  });

describe('what cannot be read', () => {
  it('asks for the trash flag and leaves trashed issues out, counted', async () => {
    const { client: reader, sent } = altered('Issues', (answer) => {
      const index = nodeAt(answer, 'ENG-6');
      const node = answer.data.issues.nodes[index];
      if (node) node.trashed = true;
      return answer;
    });
    const data = await readLinear(reader, null);
    expect(sent[0]).toMatch(/\btrashed\b/);
    expect(data.issues).toHaveLength(8);
    expect(data.issues.map((issue) => issue.identifier)).not.toContain('ENG-6');
    expect(data.trashed).toBe(1);
    expect(data.trashedPlaces).toHaveLength(1);
    expect(data.unreadable).toEqual([]);
  });

  // The fixtures give ENG-1 a project: a trashed issue keeps its sub-issues' place, so a failed field must show.
  it.each([
    ['on a page that answers', [] as string[]],
    ['on a page that answers with nothing', ['ENG-6']],
  ])('says that a trashed issue was read in part %s', async (_name, alsoBroken) => {
    const trash = (answer: Answer) => {
      const index = nodeAt(answer, 'ENG-1');
      const node = answer.data?.issues.nodes[index];
      if (node) node.trashed = true;
      return index;
    };
    const fail = (answer: Answer) => (trash(answer) < 0 ? answer : failField(answer, 'ENG-1', 'project'));
    const fetcher: typeof fetch = async (input, init) => {
      const response = await fetch(input, init);
      const { operationName } = JSON.parse(String(init?.body)) as { operationName: string };
      if (operationName !== 'Issues' && operationName !== 'IssueRefs') return response;
      const answer = (await response.json()) as Answer;
      if (answer.data === null) return new Response(JSON.stringify(answer), { status: 200 });
      return new Response(JSON.stringify(fail(answer)), { status: 200 });
    };
    for (const identifier of alsoBroken) fake.fail(identifier, 'state');
    try {
      const reader = new LinearClient({
        url: fake.url,
        apiKey: FAKE_LINEAR_KEY,
        fetch: fetcher,
        sleep: async () => {},
      });
      const data = await readLinear(reader, null);
      expect(data.trashedPlaces).toMatchObject([{ identifier: 'ENG-1', project: null, partlyRead: true }]);
    } finally {
      fake.heal();
    }
  });

  it('asks again when the connection breaks while the answer comes', async () => {
    const { client: reader } = altered('Issues', (answer, call) => (call === 1 ? broken() : answer));
    expect((await readLinear(reader, null)).issues).toHaveLength(9);
  });

  it('asks again after an error in an answer, and keeps everything when it was for a moment', async () => {
    const { client: reader } = altered('Issues', (answer, call) =>
      call === 1 ? failField(answer, 'ENG-1', 'assignee') : answer,
    );
    const data = await readLinear(reader, null);
    expect(data.issues).toHaveLength(9);
    expect(data.unreadable).toEqual([]);
  });

  it('leaves out an issue with a field that stays unreadable, keeping its parent, and reads the rest', async () => {
    const { client: reader, sent } = altered('Issues', (answer) => failField(answer, 'ENG-1', 'cycle'));
    const data = await readLinear(reader, null);
    expect(data.unreadable).toEqual([
      {
        ref: 'ENG-1',
        message: expect.stringMatching(/^Entity not found \(at issues\.nodes\.\d+\.cycle\)$/),
        parentRef: null,
      },
    ]);
    // Its sub-issues are read: whether they can be made depends on what is in Thrustq.
    expect(data.issues).toHaveLength(8);
    // The page with the error was asked for three times, the other one once.
    expect(sent).toHaveLength(4);
  });

  it.each(['comments', 'labels', 'relations', 'inverseRelations', 'state', 'team'])(
    'finds the one issue whose %s, never null, takes the whole page with it',
    async (field) => {
      fake.requests.length = 0;
      fake.fail('ENG-6', field);
      try {
        const data = await readLinear(client(), null);
        expect(data.unreadable).toEqual([
          { ref: 'ENG-6', message: `Entity not found (at issue.${field})`, parentRef: 'ENG-5' },
        ]);
        expect(data.issues).toHaveLength(8);
        // The page it was not on was not asked for one by one.
        const asked = fake.requests.filter((request) => request.operationName === 'IssueOne');
        expect(asked.length).toBeLessThan(9);
        expect(asked.map((request) => request.variables.id)).toContain('ENG-6');
      } finally {
        fake.heal();
      }
    },
  );

  it.each([401, 403])('stops when a later read is refused with %i, instead of leaving issues out', async (status) => {
    const { client: reader } = altered('IssueMore_comments', () => new Response('{}', { status }));
    await expect(readLinear(reader, null)).rejects.toThrow(new RegExp(String(status)));
  });

  it('stops when an issue asked for by itself is refused', async () => {
    const { client: reader } = altered('IssueOne', () => new Response('{}', { status: 401 }));
    fake.fail('ENG-6', 'state');
    try {
      await expect(readLinear(reader, null)).rejects.toThrow(/401/);
    } finally {
      fake.heal();
    }
  });

  it('stops when a later read says the key is not accepted, whatever the status', async () => {
    const errors = [{ message: 'Authentication required', extensions: { code: 'AUTHENTICATION_ERROR' } }];
    const { client: reader } = altered(
      'IssueMore_comments',
      () => new Response(JSON.stringify({ errors }), { status: 400 }),
    );
    await expect(readLinear(reader, null)).rejects.toThrow(/Authentication required/);
  });

  it('does not take a later read that has an error for a whole one', async () => {
    const { client: reader } = altered('IssueMore_comments', (answer) => ({
      ...answer,
      errors: [{ message: 'Entity not found', path: ['issue', 'comments', 'nodes', 0, 'user'] }],
    }));
    const data = await readLinear(reader, null);
    expect(refs(data.unreadable)).toEqual(['ENG-4']);
  });

  it('reports a node that is not there', async () => {
    const { client: reader } = altered('Issues', (answer) => {
      const index = nodeAt(answer, 'MOB-1');
      if (index < 0) return answer;
      answer.data.issues.nodes[index] = null;
      return { ...answer, errors: [{ message: 'Entity not found', path: ['issues', 'nodes', index] }] };
    });
    const data = await readLinear(reader, null);
    expect(refs(data.unreadable)).toEqual(['an issue with no identifier (id unknown)']);
    expect(data.issues).toHaveLength(8);
  });

  it('stops at an error about the list itself: what is missing cannot be told', async () => {
    const { client: reader } = altered('Issues', (answer) => ({
      ...answer,
      errors: [{ message: 'Internal error', path: ['issues', 'pageInfo'] }],
    }));
    await expect(readLinear(reader, null)).rejects.toThrow(/Internal error/);
  });

  it.each([
    ['is not found', () => ({ data: null, errors: [{ message: 'Entity not found: Issue' }] }) as unknown as Answer],
    ['is gone', () => ({ data: { issue: null } }) as unknown as Answer],
    ['answers 404', () => new Response('{}', { status: 404 })],
    ['never answers', broken],
  ])('leaves out the one issue whose other comments %s', async (_name, answer) => {
    const { client: reader } = altered('IssueMore_comments', answer);
    const data = await readLinear(reader, null);
    expect(refs(data.unreadable)).toEqual(['ENG-4']);
    // ENG-5, the sub-issue of ENG-4, has a sub-issue of its own, so it is top-level anyway and stays.
    expect(data.issues).toHaveLength(8);
  });

  it('stops when the rate limit does not end, instead of leaving issues out', async () => {
    const { client: reader } = altered('IssueMore_comments', () => new Response('{}', { status: 429 }));
    await expect(readLinear(reader, null)).rejects.toThrow(/429/);
  });

  it('writes a name on one line, so that the first line of a comment stays whole', async () => {
    const { client: reader } = altered('IssueMore_comments', (answer) => {
      const author = answer.data.issue?.comments.nodes[0]?.externalUser;
      if (author) author.name = 'Support\n(Intercom)';
      return answer;
    });
    const data = await readLinear(reader, null);
    const eng4 = data.issues.find((issue) => issue.identifier === 'ENG-4');
    expect(eng4?.comments.at(-1)?.author).toBe('Support (Intercom)');
  });
});
