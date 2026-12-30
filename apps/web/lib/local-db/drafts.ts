/**
 * Description drafts (ADR 0002, Conflicts): the text of a save the server refused with `description_conflict`, kept
 * until the person chooses Use mine or Discard. Storage only; when a draft is made, folded or shown belongs to the
 * sync engine and the issue page.
 */
import { mutationRegistry } from '@thrustq/shared';
import { liveQuery } from 'dexie';
import { mergeParagraphs } from './merge-paragraphs';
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
 * Deletes the drafts of issues and documents the confirmed copy no longer holds (the person lost access, or it was
 * deleted): after any pull the copy holds nothing the person can't see (ADR 0002, Access loss). Returns the ids
 * cleared.
 */
export function pruneDrafts(db: LocalDatabase): Promise<string[]> {
  return db.transaction('rw', db.drafts, db.issue, db.document, async () => {
    const drafts = await db.drafts.toArray();
    if (drafts.length === 0) return [];
    const ids = drafts.map((draft) => draft.issue_id);
    const issues = await db.issue.bulkGet(ids);
    const documents = await db.document.bulkGet(ids);
    const gone = ids.filter((_, index) => issues[index] === undefined && documents[index] === undefined);
    await db.drafts.bulkDelete(gone);
    return gone;
  });
}

/** What one queued description save brings to a draft, or a save of a document's content. */
export type DescriptionSave = {
  /** The issue, or the document when `kind` says so. */
  issueId: string;
  kind?: 'document';
  text: string;
  baseVersion: number;
  /** `QueuedMutation.over`; absent on a save queued before that was recorded. */
  over?: string | null;
};

/**
 * The issue or document whose text a queued change saves, or `null` for any other change. By the arguments as they are:
 * a save that would not parse still waits for the one before it.
 */
export function savedTextOf({ name, args }: Pick<QueueEntry, 'name' | 'args'>): string | null {
  if (name === 'issue.set_description' && typeof args.issue_id === 'string') return args.issue_id;
  if (name === 'document.set_content' && typeof args.document_id === 'string') return args.document_id;
  return null;
}

/**
 * What a queued `issue.set_description` or `document.set_content` says, or `null` when it is another mutation or its
 * arguments don't parse.
 */
export function descriptionSaveOf(entry: Pick<QueueEntry, 'name' | 'args' | 'over'>): DescriptionSave | null {
  const { name } = entry;
  if (name !== 'issue.set_description' && name !== 'document.set_content') return null;
  const parsed = mutationRegistry.get(name)?.args.safeParse(entry.args);
  if (!parsed?.success) return null;
  const args = parsed.data as {
    issue_id: string;
    description: string;
    document_id: string;
    content: string;
    base_version: number;
  };
  return {
    ...(name === 'document.set_content'
      ? { issueId: args.document_id, kind: 'document' as const, text: args.content }
      : { issueId: args.issue_id, text: args.description }),
    baseVersion: args.base_version,
    ...(entry.over !== undefined && { over: entry.over }),
  };
}

/**
 * The parts `text` is made of. A tab of an older build edits `text` and leaves `parts` as they were: then `text` is all
 * there is to go by.
 */
const partsOf = ({ text, parts }: Pick<DescriptionDraft, 'text' | 'parts'>): string[] =>
  parts?.join('\n\n') === text ? [...parts] : [text];

/** Where `over` stands in the draft as whole parts in a row: what was folded in since it was read is around it. */
function runOf(parts: readonly string[], over: string): { from: number; length: number } | null {
  if (over === '') return null;
  for (let from = 0; from < parts.length; from++) {
    for (let to = from + 1; to <= parts.length; to++) {
      if (parts.slice(from, to).join('\n\n') === over) return { from, length: to - from };
    }
  }
  return null;
}

/**
 * Puts `text`, typed on top of `over`, into a draft that may hold text its writer never saw (another tab's). It
 * replaces what it was typed on (the whole draft, or the parts it was made of) and nothing else. When those parts have
 * changed since, the two are merged by paragraph (`mergeParagraphs`). Anything else stays beside it, a blank line
 * between, so no text is lost. A text that starts with a whole part holds that part already, and replaces it.
 */
export function mergeDraftText(
  draft: Pick<DescriptionDraft, 'text' | 'parts'>,
  text: string,
  over: string,
): Pick<DescriptionDraft, 'text' | 'parts'> {
  if (over === draft.text) return { text };
  const parts = partsOf(draft);
  const run = runOf(parts, over);
  if (run) parts.splice(run.from, run.length, text);
  else {
    const merged = over === '' ? null : mergeParagraphs(over, text, draft.text);
    if (merged !== null) return { text: merged };
    const at = parts.findIndex((part) => text.startsWith(part));
    if (at < 0) parts.push(text);
    else parts[at] = text;
  }
  const kept = parts.filter((part) => part !== '');
  return kept.length > 1 ? { text: kept.join('\n\n'), parts: kept } : { text: kept[0] ?? '' };
}

/** `draft` with `mergeDraftText` done to it; the same object when its text stays as it is. */
export function mergeIntoDraft(draft: DescriptionDraft, text: string, over: string): DescriptionDraft {
  const merged = mergeDraftText(draft, text, over);
  if (merged.text === draft.text) return draft;
  const { parts: _, ...rest } = draft;
  return { ...rest, ...merged, updated_at: new Date().toISOString() };
}

/**
 * `grew_from` after the person turned `draft`'s text into `text`, typed on `over`: the earlier beginnings the edit left
 * alone, and `over` when the edit only added to it.
 */
export function grownFrom(draft: Pick<DescriptionDraft, 'text' | 'grew_from'>, text: string, over: string): number[] {
  let same = 0;
  while (same < text.length && text[same] === draft.text[same]) same++;
  const kept = (draft.grew_from ?? []).filter((length) => length <= same);
  if (over !== '' && over !== text && text.startsWith(over) && !kept.includes(over.length)) kept.push(over.length);
  return kept;
}

/** Whether the draft has this text already: whole, as one of its parts, or typed further at its end. */
function holds(draft: DescriptionDraft, text: string): boolean {
  if (draft.text === text || partsOf(draft).includes(text)) return true;
  return draft.text.startsWith(text) && (draft.grew_from ?? []).includes(text.length);
}

/** The draft with a later save of its issue in it: one that was refused, or queued behind the refused one. */
export function foldSave(
  draft: DescriptionDraft,
  save: Pick<DescriptionSave, 'text' | 'over' | 'baseVersion'>,
): DescriptionDraft {
  if (typeof save.over === 'string') return mergeIntoDraft(draft, save.text, save.over);
  // "Use mine" behind another save's refusal is added beside what waits, unless the draft has this text already. A
  // longer text counts only when the person typed it on from this one: otherwise the end may have been cut on purpose.
  // The same for a save of a build that recorded nothing, written against the version the draft was: it is from another
  // stay in the field, which never saw the draft's text.
  if (save.over === null || save.baseVersion === draft.base_version) {
    return holds(draft, save.text) ? draft : mergeIntoDraft(draft, save.text, '');
  }
  // A later save of a build that recorded nothing replaces the draft, as that build did: the newest text wins, and what
  // the person wrote in the draft since stays alone.
  return draft.source === 'edited' ? draft : mergeIntoDraft(draft, save.text, draft.text);
}

/**
 * The draft a refused save leaves (`description_conflict`): its text, the version it was written against and the
 * version the server answered. A draft that is there already takes the text in (`foldSave`) and learns the new version.
 */
export function refusedDraft(
  save: DescriptionSave,
  serverVersion: number | null,
  existing: DescriptionDraft | undefined,
): DescriptionDraft {
  if (existing) return { ...foldSave(existing, save), server_version: serverVersion };
  return {
    issue_id: save.issueId,
    ...(save.kind && { kind: save.kind }),
    text: save.text,
    base_version: save.baseVersion,
    server_version: serverVersion,
    source: 'rejected',
    updated_at: new Date().toISOString(),
  };
}
