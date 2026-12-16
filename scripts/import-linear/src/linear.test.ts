import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkLinearKey, LINEAR_API_URL, LinearClient, LinearError, parseLinearUrl, readLinear } from './linear.ts';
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
      team: { key: 'ENG', name: 'Engineering' },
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
