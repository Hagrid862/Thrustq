/**
 * Description drafts (ADR 0002, Conflicts): the text of a save the server refused with `description_conflict`, kept
 * until the person chooses Use mine or Discard. Storage only; when a draft is made, folded or shown belongs to the
 * sync engine and the issue page.
 */
import type { DescriptionDraft, LocalDatabase } from './schema';

/** The draft of an issue, or `undefined`. */
export function readDraft(db: LocalDatabase, issueId: string): Promise<DescriptionDraft | undefined> {
  return db.drafts.get(issueId);
}

/** Every draft: what the engine shows the pages. */
export function readDrafts(db: LocalDatabase): Promise<DescriptionDraft[]> {
  return db.drafts.toArray();
}

/** Stores a draft, replacing the issue's earlier one. */
export async function putDraft(db: LocalDatabase, draft: DescriptionDraft): Promise<void> {
  await db.drafts.put(draft);
}

/** Deletes the draft of an issue; nothing happens when there is none. */
export async function deleteDraft(db: LocalDatabase, issueId: string): Promise<void> {
  await db.drafts.delete(issueId);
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
