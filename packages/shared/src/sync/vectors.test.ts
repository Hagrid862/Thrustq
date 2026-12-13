import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkSyncVector, type SyncVector, syncVectorSchema } from './vectors.js';

const directory = new URL('../../sync-vectors/', import.meta.url);
const files = readdirSync(directory)
  .filter((file) => file.endsWith('.json'))
  .sort();
const read = (file: string): unknown => JSON.parse(readFileSync(new URL(file, directory), 'utf8'));

describe('the sync test vectors', () => {
  it('include the five spike cases and the ones added since', () => {
    expect(files).toEqual([
      '1-first-sync.json',
      '10-saved-views.json',
      '11-assignment-markers.json',
      '2-offline-change.json',
      '3-removed-from-private.json',
      '4-moved-into-private.json',
      '5-concurrent-status.json',
      '6-offline-create.json',
      '7-concurrent-fields.json',
      '8-comments.json',
      '9-sub-issues.json',
    ]);
  });

  describe.each(files)('%s', (file) => {
    it('matches the vector format', () => {
      const result = syncVectorSchema.safeParse(read(file));
      expect(result.error?.issues ?? []).toEqual([]);
      expect(result.data?.name).toBe(file.replace(/\.json$/, ''));
    });

    it('has steps that fit together', () => {
      expect(checkSyncVector(syncVectorSchema.parse(read(file)))).toEqual([]);
    });
  });
});

describe('checkSyncVector', () => {
  const vector = syncVectorSchema.parse(read('2-offline-change.json'));
  const clone = (): SyncVector => structuredClone(vector);

  it('finds a push of a mutation the client never queued', () => {
    const broken = clone();
    broken.steps = broken.steps.filter((step) => step.do !== 'act');
    expect(checkSyncVector(broken)).toContainEqual(expect.stringMatching(/was not queued by an earlier act step/));
  });

  it('finds a cursor that was never answered', () => {
    const broken = clone();
    const pull = broken.steps.findLast((step) => step.do === 'pull');
    if (pull?.do === 'pull') pull.request.cursor = 'nowhere';
    expect(checkSyncVector(broken)).toContainEqual(expect.stringMatching(/cursor "nowhere" was never answered/));
  });

  it('finds results that are not for the mutations sent', () => {
    const broken = clone();
    const push = broken.steps.find((step) => step.do === 'push');
    if (push?.do === 'push' && push.response.status === 200 && push.response.body.type === 'results') {
      push.response.body.results = [];
    }
    expect(checkSyncVector(broken)).toContainEqual(
      expect.stringMatching(/fewer results, but the last is not an error/),
    );
  });

  it('finds arguments that the result says are invalid', () => {
    const broken = clone();
    const push = broken.steps.find((step) => step.do === 'push');
    if (push?.do === 'push' && push.response.status === 200 && push.response.body.type === 'results') {
      const [first] = push.response.body.results;
      if (first)
        push.response.body.results = [{ ...first, status: 'rejected', code: 'validation_failed', message: '' }];
    }
    expect(checkSyncVector(broken)).toContainEqual(expect.stringMatching(/args of .* are valid/));
  });

  const pushResults = (step: SyncVector['steps'][number] | undefined) => {
    if (step?.do !== 'push' || step.response.status !== 200 || step.response.body.type !== 'results') {
      throw new Error('Not a push with results');
    }
    const [first] = step.response.body.results;
    const [mutation] = step.request.mutations;
    if (!first || !mutation) throw new Error('An empty push');
    return { step, body: step.response.body, mutation };
  };
  const retryOf = (broken: SyncVector) => pushResults(broken.steps.find((step) => step.do === 'push' && step.retry));
  const rejected = (mutation_id: string, message = '') =>
    ({ mutation_id, status: 'rejected', code: 'not_found', message }) as const;

  it('finds a retry with another request than the push before it', () => {
    const broken = clone();
    const { step, body, mutation } = retryOf(broken);
    // A mutation that was queued, so only the retry rule can object.
    const another = { ...mutation, mutation_id: '0193a000-0000-7000-8000-000000000299' };
    broken.steps.unshift({ do: 'act', actor: step.actor, mutation: another });
    step.request.mutations = [mutation, another];
    body.results.push({ mutation_id: another.mutation_id, status: 'applied', result: {} });
    expect(checkSyncVector(broken)).toEqual([
      expect.stringMatching(/retry's request differs/),
      expect.stringMatching(/retry's response differs/),
    ]);
  });

  it('finds a retry that expects other results', () => {
    const broken = clone();
    const { body, mutation } = retryOf(broken);
    body.results = [rejected(mutation.mutation_id)];
    expect(checkSyncVector(broken)).toEqual([expect.stringMatching(/retry's response differs/)]);
  });

  it('finds a retry of a push with an error result, which is not a replay', () => {
    const broken = clone();
    const original = pushResults(broken.steps.find((step) => step.do === 'push'));
    const retry = retryOf(broken);
    const error = { status: 'error', code: 'internal_error', message: '' } as const;
    original.body.results = [{ mutation_id: original.mutation.mutation_id, ...error }];
    retry.body.results = [{ mutation_id: retry.mutation.mutation_id, ...error }];
    expect(checkSyncVector(broken)).toEqual([expect.stringMatching(/has an error result, which is not stored/)]);
  });

  it('finds a retry with no earlier push', () => {
    const broken = clone();
    broken.steps = broken.steps.filter((step) => step.do !== 'push' || step.retry === true);
    expect(checkSyncVector(broken)).toContainEqual(expect.stringMatching(/no earlier push by ana to retry/));
  });

  it('compares a retry whatever the order of its keys, and not its messages', () => {
    const changed = clone();
    const original = pushResults(changed.steps.find((step) => step.do === 'push'));
    const retry = retryOf(changed);
    original.body.results = [rejected(original.mutation.mutation_id, 'Not found')];
    retry.body.results = [rejected(retry.mutation.mutation_id, 'Still not found')];
    retry.step.request.mutations = [
      { ...retry.mutation, args: Object.fromEntries(Object.entries(retry.mutation.args).reverse()) },
    ];
    expect(checkSyncVector(changed)).toEqual([]);
  });

  it('refuses a vector with an unknown step', () => {
    const raw = read('1-first-sync.json') as { steps: unknown[] };
    expect(syncVectorSchema.safeParse({ ...raw, steps: [{ do: 'sleep', ms: 5 }] }).success).toBe(false);
  });
});
