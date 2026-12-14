import { beforeEach, describe, expect, it } from 'vitest';
import { openLocalDatabase } from './open';
import {
  enqueueMutation,
  getResultMark,
  markMutationApplied,
  pendingMutations,
  readQueue,
  recordMutationError,
  removeMutations,
} from './queue';
import type { LocalDatabase } from './schema';
import { ANA, useFreshIndexedDb, WORKSPACE } from './testing';
import { uuid7 } from './uuid7';

const envelope = (n: number) => ({
  mutation_id: uuid7(),
  name: 'issue.set_title',
  args: { issue_id: '01939000-0000-7000-8000-0000000000d1', title: `Title ${n}` },
});

describe('the queue', () => {
  let db: LocalDatabase;
  beforeEach(async () => {
    useFreshIndexedDb();
    ({ db } = await openLocalDatabase(ANA, WORKSPACE));
  });

  it('keeps mutations in the order they were made, pending and without results', async () => {
    const made = [envelope(1), envelope(2), envelope(3)];
    for (const entry of made) await enqueueMutation(db, entry);
    const queue = await readQueue(db);
    expect(queue.map(({ mutation_id, name, args }) => ({ mutation_id, name, args }))).toEqual(made);
    expect(queue.every((entry) => entry.state === 'pending' && entry.result === null && entry.error_count === 0)).toBe(
      true,
    );
  });

  it('refuses a mutation_id twice', async () => {
    const entry = envelope(1);
    await enqueueMutation(db, entry);
    await expect(enqueueMutation(db, entry)).rejects.toThrow();
  });

  it('sends only pending entries, oldest first, at most the limit', async () => {
    const made = [envelope(1), envelope(2), envelope(3), envelope(4)];
    for (const entry of made) await enqueueMutation(db, entry);
    await markMutationApplied(db, made[0]?.mutation_id ?? '', {});
    const next = await pendingMutations(db, 2);
    expect(next.map((entry) => entry.mutation_id)).toEqual([made[1]?.mutation_id, made[2]?.mutation_id]);
  });

  it('stores applied results with a rising mark, and ignores mutations no longer queued', async () => {
    const [first, second] = [envelope(1), envelope(2)];
    await enqueueMutation(db, first);
    await enqueueMutation(db, second);
    expect(await getResultMark(db)).toBe(0);

    expect(await markMutationApplied(db, first.mutation_id, { number: 7 })).toBe(true);
    expect(await markMutationApplied(db, second.mutation_id, {})).toBe(true);
    expect(await markMutationApplied(db, uuid7(), {})).toBe(false);

    const [a, b] = await readQueue(db);
    expect(a).toMatchObject({ state: 'applied', result: { number: 7 }, applied_mark: 1 });
    expect(b).toMatchObject({ state: 'applied', applied_mark: 2 });
    expect(await getResultMark(db)).toBe(2);
  });

  it('counts error results in a row', async () => {
    const entry = envelope(1);
    await enqueueMutation(db, entry);
    expect(await recordMutationError(db, entry.mutation_id)).toBe(1);
    expect(await recordMutationError(db, entry.mutation_id)).toBe(2);
    expect(await recordMutationError(db, uuid7())).toBeNull();
  });

  it('removes entries by mutation_id', async () => {
    const made = [envelope(1), envelope(2), envelope(3)];
    for (const entry of made) await enqueueMutation(db, entry);
    await removeMutations(db, [made[0]?.mutation_id ?? '', made[2]?.mutation_id ?? '', uuid7()]);
    expect((await readQueue(db)).map((entry) => entry.mutation_id)).toEqual([made[1]?.mutation_id]);
  });
});
