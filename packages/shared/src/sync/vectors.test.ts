import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkSyncVector, type SyncVector, syncVectorSchema } from './vectors.js';

const directory = new URL('../../sync-vectors/', import.meta.url);
const files = readdirSync(directory)
  .filter((file) => file.endsWith('.json'))
  .sort();
const read = (file: string): unknown => JSON.parse(readFileSync(new URL(file, directory), 'utf8'));

describe('the sync test vectors', () => {
  it('include the five spike cases', () => {
    expect(files).toEqual([
      '1-first-sync.json',
      '2-offline-change.json',
      '3-removed-from-private.json',
      '4-moved-into-private.json',
      '5-concurrent-status.json',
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

  it('refuses a vector with an unknown step', () => {
    const raw = read('1-first-sync.json') as { steps: unknown[] };
    expect(syncVectorSchema.safeParse({ ...raw, steps: [{ do: 'sleep', ms: 5 }] }).success).toBe(false);
  });
});
