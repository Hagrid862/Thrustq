/**
 * Rolled-back mutations and their notices (sync-protocol.md, Rejection codes and Dangling mutations; F17). The engine
 * reports every mutation it rolled back, per push answer or pull, as `Rollback`s; `rollbackNotices` turns one such
 * batch into toast texts, **one per issue** (ADR 0002), and `showRollbackNotices` raises them as `rollback` toasts,
 * which the toast viewport announces in its polite live region. Framework-free.
 */
import type { MutationResultEntry, RejectionCode } from '@thrustq/shared';
import { safeReportError } from '../report-error';
import { toast } from '../toast';
import type { Anchor } from './dangling';

type Rejected = Extract<MutationResultEntry, { status: 'rejected' }>;

/** Why a mutation was rolled back. */
export type RollbackReason =
  /** The server refused it: final. */
  | { kind: 'rejected'; code: RejectionCode; details?: Rejected['details'] }
  /** Five `error` results in a row: never applied, given up. */
  | { kind: 'failed' }
  /** Applied, but without the estimate it carried: the team's scale stopped having it (decision 72). */
  | { kind: 'estimate_dropped' }
  /** Applied, but without the milestone it carried: deleted meanwhile, or another project's (#775). */
  | { kind: 'milestone_dropped' }
  /**
   * The dangling rule: a row it needs is gone (purged, deleted, or its create was rolled back). `purged`: the lost
   * row is a comment that went with its whole issue, so the person lost access (it was not deleted).
   */
  | { kind: 'dangling'; anchor: Anchor; purged?: boolean };

export type Rollback = {
  mutationId: string;
  name: string;
  args: Record<string, unknown>;
  reason: RollbackReason;
  /** The issue the mutation was about, if any, as the person saw it before the rollback. */
  issue: { id: string; key: string | null } | null;
};

/** Codes shown inline in the dialog that sent the (online) mutation: it waits for `settled`, no toast. */
const INLINE_CODES = new Set<RejectionCode>([
  'label_name_taken',
  'invalid_label',
  'prefix_taken',
  'last_owner',
  'triage_project',
  'membership_invalid',
  'invalid_team',
]);

/** Codes that mean a bug on our side: reported to the error tracker. */
const REPORTED_CODES = new Set<RejectionCode>(['unknown_mutation', 'validation_failed', 'id_conflict']);

/** Why a change was refused, as a clause with no punctuation ("you can’t change this"), or `null` when there is nothing to say. */
export function reasonClause(reason: RollbackReason): string | null {
  if (reason.kind === 'failed') return null;
  if (reason.kind === 'estimate_dropped') return 'the team’s estimate scale changed';
  if (reason.kind === 'milestone_dropped') return 'that milestone is gone';
  if (reason.kind === 'dangling') {
    return reason.anchor.entity === 'comment' && !reason.purged
      ? 'this comment was deleted'
      : 'you no longer have access';
  }
  switch (reason.code) {
    case 'not_found':
      return 'you no longer have access';
    case 'forbidden':
      return 'you can’t change this';
    case 'archived':
      return 'this project is archived';
    case 'comment_deleted':
      return 'this comment was deleted';
    case 'assignee_no_access':
      return 'the assignee can’t see this project';
    case 'invalid_parent':
      return 'it can’t be a sub-issue there';
    case 'invalid_label':
      return 'that label can’t be used like that';
    case 'invalid_cycle':
      return 'that cycle belongs to another team';
    case 'description_conflict':
      return 'the description changed meanwhile. Your text is kept as a draft';
    default:
      return null;
  }
}

/**
 * A refused `issue.set_estimate`: `validation_failed` without `details` (the arguments are fine). The team's scale
 * stopped having the value before the push (sync-protocol.md, decision 72), so it is no bug.
 */
function isScaleChange({ name, args, reason }: Rollback): boolean {
  return (
    name === 'issue.set_estimate' &&
    typeof args.estimate === 'number' &&
    reason.kind === 'rejected' &&
    reason.code === 'validation_failed' &&
    !reason.details
  );
}

/** A document's text and title refuse with the code of an issue's description (#710), which says the wrong thing. */
function documentClause({ name, args, reason }: Rollback): string | null {
  if (reason.kind !== 'rejected' || reason.code !== 'description_conflict') return null;
  if (name === 'document.set_title') {
    return `someone else renamed this document. Your title “${String(args.title)}” wasn’t saved`;
  }
  return name === 'document.set_content' ? 'the document changed meanwhile. Your text is kept as a draft' : null;
}

/** What follows "Couldn’t save WEB-42", per reason: say what happened, no blame, no exclamation mark (glossary). */
function because(rollback: Rollback): string {
  const clause = isScaleChange(rollback)
    ? 'the team’s estimate scale changed'
    : (documentClause(rollback) ?? reasonClause(rollback.reason));
  return clause === null ? '.' : `: ${clause}.`;
}

/** Whether a rollback is told in a toast at all. */
function isNoticed(rollback: Rollback): boolean {
  return !(rollback.reason.kind === 'rejected' && INLINE_CODES.has(rollback.reason.code));
}

/**
 * The toast texts for one batch of rollbacks: one per issue, in the order the issues first appear, then at most one
 * for changes not about an issue. An issue's text gives the reason of its first refused mutation; a dependant dropped
 * by the dangling rule only explains itself when nothing else about that issue was refused.
 */
export function rollbackNotices(rollbacks: readonly Rollback[]): string[] {
  const groups = new Map<string, Rollback[]>();
  for (const rollback of rollbacks) {
    if (!isNoticed(rollback)) continue;
    const key = rollback.issue ? `issue:${rollback.issue.id}` : 'other';
    const group = groups.get(key);
    if (group) group.push(rollback);
    else groups.set(key, [rollback]);
  }
  const texts: string[] = [];
  let other: string | null = null;
  for (const [key, group] of groups) {
    const lead = group.find((rollback) => rollback.reason.kind !== 'dangling') ?? (group[0] as Rollback);
    if (key === 'other') {
      other = `Couldn’t save your change${because(lead)}`;
      continue;
    }
    const issueKey = lead.issue?.key ?? group.find((rollback) => rollback.issue?.key)?.issue?.key;
    // Applied without some of what it carried: saved, not refused. Both at once are told as one.
    if (lead.reason.kind === 'estimate_dropped' || lead.reason.kind === 'milestone_dropped') {
      const without = lead.reason.kind === 'estimate_dropped' ? 'its estimate' : 'its milestone';
      const both = group.some((rollback) => rollback.reason.kind === 'milestone_dropped') && without === 'its estimate';
      texts.push(
        `Saved ${issueKey ?? 'the issue'} without ${both ? 'its estimate and milestone.' : `${without}${because(lead)}`}`,
      );
      continue;
    }
    texts.push(issueKey ? `Couldn’t save ${issueKey}${because(lead)}` : `Couldn’t save${because(lead)}`);
  }
  if (other) texts.push(other);
  return texts;
}

/**
 * Mutations whose refusal somebody else tells, in one notice for all of them (bulk edit, #453): a bulk change of fifty
 * issues must not raise fifty toasts. `claimRollbackNotices` hands the notice over until `release` is called; a
 * claimed rollback still reaches the error tracker when it means a bug, it only raises no toast of its own.
 */
const claimed = new Set<string>();

export function claimRollbackNotices(mutationIds: readonly string[]): () => void {
  for (const id of mutationIds) claimed.add(id);
  return () => {
    for (const id of mutationIds) claimed.delete(id);
  };
}

/** Raises the toasts of one batch, and reports rejections that mean a bug on our side. */
export function showRollbackNotices(rollbacks: readonly Rollback[], raise: typeof toast = toast): void {
  for (const rollback of rollbacks) {
    const { reason } = rollback;
    if (reason.kind === 'rejected' && REPORTED_CODES.has(reason.code) && !isScaleChange(rollback)) {
      safeReportError(new Error(`The server rejected ${rollback.name} with ${reason.code}`));
    }
  }
  const told = claimed.size === 0 ? rollbacks : rollbacks.filter((rollback) => !claimed.has(rollback.mutationId));
  for (const text of rollbackNotices(told)) raise(text, { kind: 'rollback' });
}
