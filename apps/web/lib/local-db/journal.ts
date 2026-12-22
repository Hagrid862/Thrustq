/**
 * A copy of what the person just did, until IndexedDB has it (#566). A change shows before its IndexedDB write commits,
 * and that write can wait behind a pull's transaction: a page reloaded, closed or killed then takes it along.
 * `localStorage` is written synchronously, before the engine's first `await`, so it survives that. The copy is removed
 * once the write committed; what a page left behind is moved into the database by the next page, or the next push of
 * another open tab (`recoverJournal`).
 *
 * Best effort: with storage blocked or full nothing is kept and the write is as safe as IndexedDB alone.
 */
import type { MutationEnvelope } from '@thrustq/shared';
import { spendDraft, type UsedDraft } from './drafts';
import { enqueueMutation } from './queue';
import type { DescriptionDraft, LocalDatabase } from './schema';

const PREFIX = 'thrustq-journal/';

/** A queued mutation the database may not have. `at` and `order` keep the order the person made them in. */
type MutationRecord = { at: number; order: number; envelope: MutationEnvelope; consumeDraft?: UsedDraft };

let order = 0;

const mutationKey = (database: string, mutationId: string) => `${PREFIX}${database}/mutation/${mutationId}`;
const draftKey = (database: string, issueId: string) => `${PREFIX}${database}/draft/${issueId}`;

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Blocked or full: see above.
  }
}

function remove(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Blocked: there was nothing to write either.
  }
}

/** Every journal key that starts with `prefix`, with what is stored there. */
function entries(prefix: string): { key: string; value: string }[] {
  try {
    const found: { key: string; value: string }[] = [];
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (!key?.startsWith(prefix)) continue;
      const value = localStorage.getItem(key);
      if (value !== null) found.push({ key, value });
    }
    return found;
  } catch {
    return [];
  }
}

function parse(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed !== null && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function toMutationRecord(value: string): MutationRecord | null {
  const record = parse(value) as Partial<MutationRecord> | null;
  const envelope = record?.envelope;
  if (typeof record?.at !== 'number' || typeof record.order !== 'number') return null;
  if (typeof envelope?.mutation_id !== 'string' || typeof envelope.name !== 'string') return null;
  return envelope.args !== null && typeof envelope.args === 'object' ? (record as MutationRecord) : null;
}

function toDraft(value: string): DescriptionDraft | null {
  const draft = parse(value) as Partial<DescriptionDraft> | null;
  if (typeof draft?.issue_id !== 'string' || typeof draft.text !== 'string') return null;
  return typeof draft.updated_at === 'string' ? (draft as DescriptionDraft) : null;
}

/** Keeps a mutation until `forgetMutations`. `consumeDraft`: the draft the same write uses up (`spendDraft`). */
export function journalMutation(database: string, envelope: MutationEnvelope, consumeDraft?: UsedDraft): void {
  const record: MutationRecord = { at: Date.now(), order: order++, envelope, consumeDraft };
  write(mutationKey(database, envelope.mutation_id), record);
}

/** The database has these, or the person was told they were not saved. */
export function forgetMutations(database: string, mutationIds: readonly string[]): void {
  for (const mutationId of mutationIds) remove(mutationKey(database, mutationId));
}

/** Keeps the newest text of a draft until it is forgotten. */
export function journalDraft(database: string, draft: DescriptionDraft): void {
  write(draftKey(database, draft.issue_id), draft);
}

/** Removes a draft's copy. With `stored`, only if nothing newer was typed since that was written. */
export function forgetDraft(database: string, issueId: string, stored?: DescriptionDraft): void {
  const key = draftKey(database, issueId);
  if (stored) {
    try {
      if (localStorage.getItem(key) !== JSON.stringify(stored)) return;
    } catch {
      return;
    }
  }
  remove(key);
}

/** Removes a draft's copy unless it holds a later text than the one a save used. */
export function forgetUsedDraft(database: string, used: UsedDraft): void {
  const coming = journaledDraft(database, used.issue_id);
  if (!coming || coming.updated_at <= used.updated_at) remove(draftKey(database, used.issue_id));
}

/** The draft text still on its way into the database, if any. */
export function journaledDraft(database: string, issueId: string): DescriptionDraft | undefined {
  const kept = entries(draftKey(database, issueId)).find(({ key }) => key === draftKey(database, issueId));
  return (kept && toDraft(kept.value)) ?? undefined;
}

/** The mutations kept for a database: its queue may not have them yet. */
export function journaledMutations(database: string): MutationEnvelope[] {
  return entries(`${PREFIX}${database}/mutation/`).flatMap(({ value }) => toMutationRecord(value)?.envelope ?? []);
}

/** The `mutation_id`s kept for a database: what `countUnsentChanges` adds to the queue. */
export function journaledMutationIds(database: string): string[] {
  return journaledMutations(database).map((envelope) => envelope.mutation_id);
}

/** Deletes the copies of every database `keep` doesn't return `true` for: they go when the database does. */
export function clearJournals(keep?: (database: string) => boolean): void {
  for (const { key } of entries(PREFIX)) {
    const database = key.slice(PREFIX.length).split('/')[0] ?? '';
    if (!keep?.(database)) remove(key);
  }
}

/** What `recoverJournal` changed in the drafts, for a page that already shows them. */
export type RecoveredDrafts = {
  /** Drafts that hold a newer text than before. */
  written: DescriptionDraft[];
  /** Issues whose draft a recovered mutation used. */
  used: string[];
};

/**
 * Moves what a page left behind into the database: draft texts first, then the mutations, appended to the queue in the
 * order they were made (one that is already there is not added again). `skip`: the mutations this page is writing
 * itself. With nothing kept, the usual case, it doesn't touch IndexedDB.
 */
export async function recoverJournal(
  db: LocalDatabase,
  skip: ReadonlySet<string> = new Set(),
): Promise<RecoveredDrafts> {
  const recovered: RecoveredDrafts = { written: [], used: [] };
  for (const { key, value } of entries(`${PREFIX}${db.name}/draft/`)) {
    const draft = toDraft(value);
    if (draft) {
      await db.transaction('rw', db.drafts, async () => {
        // No draft any more: it was used, discarded or its issue is gone. It doesn't come back.
        const current = await db.drafts.get(draft.issue_id);
        if (current && current.updated_at <= draft.updated_at) {
          await db.drafts.put(draft);
          recovered.written.push(draft);
        }
      });
      // Not the newer text another open tab may have typed meanwhile.
      forgetDraft(db.name, draft.issue_id, draft);
    } else remove(key);
  }

  const left = entries(`${PREFIX}${db.name}/mutation/`)
    .map(({ key, value }) => ({ key, record: toMutationRecord(value) }))
    .filter(({ record }) => !record || !skip.has(record.envelope.mutation_id));
  if (left.length === 0) return recovered;
  const records = left
    .flatMap(({ key, record }) => (record ? { key, ...record } : []))
    .sort((a, b) => a.at - b.at || a.order - b.order);
  await db.transaction('rw', db.queue, db.drafts, async () => {
    for (const { key, envelope, consumeDraft } of records) {
      if (await db.queue.get({ mutation_id: envelope.mutation_id })) continue;
      // Gone since it was read: the tab that was writing it gave up and told the person.
      if (!entries(key).some((kept) => kept.key === key)) continue;
      await enqueueMutation(db, envelope);
      if (consumeDraft === undefined) continue;
      const newer = await spendDraft(db, consumeDraft);
      if (newer) recovered.written.push(newer);
      else recovered.used.push(consumeDraft.issue_id);
    }
  });
  for (const { key } of left) remove(key);
  return recovered;
}
