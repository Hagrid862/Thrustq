/**
 * Description drafts (ADR 0002, Conflicts): the text of a save the server refused with `description_conflict`, kept
 * until the person chooses Use mine or Discard. Storage only; when a draft is made, folded or shown belongs to the
 * sync engine and the issue page.
 */
import { mutationRegistry } from '@thrustq/shared';
import { liveQuery } from 'dexie';
import type { DescriptionDraft, LocalDatabase, QueueEntry } from './schema';

/** The draft of an issue, or `undefined`. */
export function readDraft(db: LocalDatabase, issueId: string): Promise<DescriptionDraft | undefined> {
  return db.drafts.get(issueId);
}

/** Every draft: what the engine shows the pages. */
export function readDrafts(db: LocalDatabase): Promise<DescriptionDraft[]> {
  return db.drafts.toArray();
}

/**
 * Calls `change` with every draft whenever the table changes, also by another tab. Never opens a database that was
 * closed meanwhile: a query would bring a deleted one back, empty. Returns a function that stops it.
 */
export function watchDrafts(db: LocalDatabase, change: (drafts: DescriptionDraft[]) => void): () => void {
  const subscription = liveQuery(async () => (db.isOpen() ? db.drafts.toArray() : null)).subscribe({
    next: (drafts) => {
      if (drafts) change(drafts);
    },
    // The database closed under the query: there is nothing to show any more.
    error: () => {},
  });
  return () => subscription.unsubscribe();
}

/** Stores a draft, replacing the issue's earlier one. */
export async function putDraft(db: LocalDatabase, draft: DescriptionDraft): Promise<void> {
  await db.drafts.put(draft);
}

/** Deletes the draft of an issue; nothing happens when there is none. */
export async function deleteDraft(db: LocalDatabase, issueId: string): Promise<void> {
  await db.drafts.delete(issueId);
}

/** The draft a save was made from, as the person saw it. */
export type UsedDraft = Pick<DescriptionDraft, 'issue_id' | 'text' | 'updated_at'>;

/**
 * Deletes the draft a save was made from, inside the transaction that queues the save. A later text another tab typed
 * meanwhile stays, and is returned: it is never deleted unsent.
 */
export async function spendDraft(db: LocalDatabase, used: UsedDraft): Promise<DescriptionDraft | undefined> {
  const stored = await db.drafts.get(used.issue_id);
  if (stored && stored.updated_at > used.updated_at && stored.text !== used.text) return stored;
  await db.drafts.delete(used.issue_id);
  return undefined;
}

/**
 * Deletes the drafts of issues the confirmed copy no longer holds (the person lost access, or the issue was deleted):
 * after any pull the copy holds nothing the person can't see (ADR 0002, Access loss). Returns the issues cleared.
 */
export function pruneDrafts(db: LocalDatabase): Promise<string[]> {
  return db.transaction('rw', db.drafts, db.issue, async () => {
    const drafts = await db.drafts.toArray();
    if (drafts.length === 0) return [];
    const found = await db.issue.bulkGet(drafts.map((draft) => draft.issue_id));
    const gone = drafts.filter((_, index) => found[index] === undefined).map((draft) => draft.issue_id);
    await db.drafts.bulkDelete(gone);
    return gone;
  });
}

/** What a queued `issue.set_description` says, or `null` when it is another mutation or its arguments don't parse. */
export function descriptionSaveOf(
  entry: Pick<QueueEntry, 'name' | 'args'>,
): { issueId: string; text: string; baseVersion: number } | null {
  if (entry.name !== 'issue.set_description') return null;
  const parsed = mutationRegistry.get('issue.set_description')?.args.safeParse(entry.args);
  if (!parsed?.success) return null;
  const { issue_id, description, base_version } = parsed.data as {
    issue_id: string;
    description: string;
    base_version: number;
  };
  return { issueId: issue_id, text: description, baseVersion: base_version };
}

/**
 * The draft a refused save leaves (`description_conflict`): its text, the version it was written against and the
 * version the server answered. A draft the person already edited keeps their text and only learns the new version.
 */
export function refusedDraft(
  save: { issueId: string; text: string; baseVersion: number },
  serverVersion: number | null,
  existing: DescriptionDraft | undefined,
): DescriptionDraft {
  if (existing?.source === 'edited') return { ...existing, server_version: serverVersion };
  return {
    issue_id: save.issueId,
    text: save.text,
    base_version: save.baseVersion,
    server_version: serverVersion,
    source: 'rejected',
    updated_at: new Date().toISOString(),
  };
}
