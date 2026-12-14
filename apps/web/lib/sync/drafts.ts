/**
 * The description drafts the pages read (ADR 0002, Conflicts): an in-memory copy of the `drafts` table, one per issue,
 * with a subscription for `useSyncExternalStore`. The table is the truth (the engine writes it first, then this);
 * this object only lets a page show a draft the moment it exists. Framework-free.
 */
import type { DescriptionDraft } from '../local-db';

export class DraftStore {
  private readonly drafts = new Map<string, DescriptionDraft>();
  private readonly listeners = new Set<() => void>();

  /** Replaces every draft, from the table: the engine's `load()`. */
  load(drafts: readonly DescriptionDraft[]): void {
    this.drafts.clear();
    for (const draft of drafts) this.drafts.set(draft.issue_id, draft);
    this.notify();
  }

  get(issueId: string): DescriptionDraft | undefined {
    return this.drafts.get(issueId);
  }

  set(draft: DescriptionDraft): void {
    this.drafts.set(draft.issue_id, draft);
    this.notify();
  }

  remove(issueIds: readonly string[]): void {
    let changed = false;
    for (const issueId of issueIds) changed = this.drafts.delete(issueId) || changed;
    if (changed) this.notify();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private notify(): void {
    for (const listener of [...this.listeners]) listener();
  }
}
