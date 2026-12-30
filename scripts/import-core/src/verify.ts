import type { IssueDetail } from './client.ts';
import { planRelations, RELATION_WORDS } from './relations.ts';
import {
  type Context,
  hasRelation,
  leftWithParent,
  loadExisting,
  loadTargets,
  misplacement,
  type Placement,
  placeIssues,
} from './run.ts';
import { isCommentOf, type PlannedIssue } from './source.ts';
import { hasPlannedStatus } from './teams.ts';
import { clip, LABEL_NAME_MAX } from './text.ts';
import type { Unreadable } from './unreadable.ts';

// `verify`: reads the workspace (a read token is enough) and compares every issue of the scope with what the plan says
// it should be: title, description, status, priority, labels, parent, project, comments and relations. It is how the owner checks
// a run.

export interface Mismatch {
  /** The ref of the issue in the source. */
  readonly ref: string;
  /** How a person knows it (`#12`). */
  readonly issue: string;
  readonly problem: string;
}

export interface VerifyResult {
  /** The name of the source, for the summary line. */
  readonly source: string;
  readonly checked: number;
  readonly mismatches: readonly Mismatch[];
  /** Issues that no run could make yet (`leftWithParent`): they are not checked, and not a difference. */
  readonly leftOut: readonly Unreadable[];
  /** Issues whose project cannot be told (`misplacement`): the rest of them is checked, and it is not a difference. */
  readonly untold: readonly Mismatch[];
  /** Evenly spaced issues that have a parent or sub-issues, as lines to read by hand. */
  readonly sample: readonly string[];
}

export async function runVerify(context: Context, sampleSize: number): Promise<VerifyResult> {
  const { source } = context;
  const targets = await loadTargets(context);
  const existing = await loadExisting(context);
  const places = placeIssues(context.scope, context.deps.mapping, targets, existing);
  const mismatches: Mismatch[] = [];
  const lines: { line: string; structural: boolean }[] = [];
  const leftOut: Unreadable[] = [];
  const untold: Mismatch[] = [];
  const bad = (ref: string, problem: string) => mismatches.push({ ref, issue: source.labelOf(ref), problem });
  const left = new Set<string>();

  for (const planned of context.scope) {
    const found = existing.get(planned.ref);
    if (!found) {
      const without = leftWithParent(source, planned, existing, left);
      if (without) {
        left.add(planned.ref);
        leftOut.push(without);
      } else bad(planned.ref, 'is not in Thrustq');
      continue;
    }
    const { detail } = found;
    if (detail.title !== planned.title.trim()) bad(planned.ref, `title differs (${detail.key})`);
    if (detail.description !== planned.description) bad(planned.ref, `description differs (${detail.key})`);
    if (!hasPlannedStatus(planned, detail))
      bad(planned.ref, `status is ${detail.status}, expected ${planned.status} (${detail.key})`);
    if (planned.priority !== undefined && detail.priority !== planned.priority)
      bad(planned.ref, `priority is ${detail.priority ?? 'unknown'}, expected ${planned.priority} (${detail.key})`);
    const expectedLabels = [
      ...new Set(planned.labels.map((label) => clip(label.name, LABEL_NAME_MAX).toLowerCase())),
    ].sort();
    const actualLabels = detail.labels.map((label) => label.name.toLowerCase()).sort();
    if (expectedLabels.join('|') !== actualLabels.join('|')) {
      bad(
        planned.ref,
        `labels are [${actualLabels.join(', ')}], expected [${expectedLabels.join(', ')}] (${detail.key})`,
      );
    }
    const parent = planned.parentRef === null ? undefined : existing.get(planned.parentRef)?.detail;
    // A sub-issue in Thrustq takes none of its own, so the run made this one top-level (`runImport`).
    const expectedParent =
      planned.parentRef === null || places.get(planned.ref)?.apart || parent?.parent
        ? null
        : (parent?.key ?? `${source.labelOf(planned.parentRef)}?`);
    if ((detail.parent?.key ?? null) !== expectedParent) {
      bad(
        planned.ref,
        `parent is ${detail.parent?.key ?? 'none'}, expected ${expectedParent ?? 'none'} (${detail.key})`,
      );
    }
    const place = misplacement(source, planned, found, places.get(planned.ref) as Placement, existing);
    if (place?.kind === 'wrong') bad(planned.ref, `${place.problem} (${detail.key})`);
    else if (place) {
      untold.push({
        ref: planned.ref,
        issue: source.labelOf(planned.ref),
        problem: `${place.problem} (${detail.key})`,
      });
    }
    const missing = planned.comments.filter(
      (comment) =>
        !found.comments.some((entry) => entry.author.id === context.userId && isCommentOf(comment, entry.body)),
    );
    if (missing.length > 0)
      bad(planned.ref, `${missing.length} of ${planned.comments.length} comments missing (${detail.key})`);
    lines.push({
      line: describeSample(source.labelOf(planned.ref), planned, detail, expectedParent, found.comments.length),
      structural: planned.parentRef !== null || context.source.issues.some((other) => other.parentRef === planned.ref),
    });
  }

  // A relation can only be there when both issues are: a missing issue of the scope is already listed above, and one
  // outside the import (or the limit) that no run has made yet is not a difference.
  for (const relation of planRelations(context.scope)) {
    const from = existing.get(relation.from);
    const to = existing.get(relation.to);
    if (!from || !to || hasRelation(relation, from, to)) continue;
    bad(
      relation.from,
      `relation is missing: ${RELATION_WORDS[relation.type]} ${source.labelOf(relation.to)} (${from.detail.key}, ${to.detail.key})`,
    );
  }

  const structural = lines.filter((entry) => entry.structural);
  const pool = structural.length >= sampleSize ? structural : lines;
  const step = pool.length / Math.max(1, Math.min(sampleSize, pool.length));
  const sample = Array.from(
    { length: Math.min(sampleSize, pool.length) },
    (_, index) => pool[Math.floor(index * step)]?.line ?? '',
  );
  return { source: source.name, checked: context.scope.length - leftOut.length, mismatches, leftOut, untold, sample };
}

/** One line of the sample: what is in Thrustq, to compare with the source by hand. */
function describeSample(
  label: string,
  planned: PlannedIssue,
  detail: IssueDetail,
  expectedParent: string | null,
  comments: number,
): string {
  const actualParent = detail.parent?.key ?? null;
  const parent =
    actualParent === expectedParent
      ? (actualParent ?? 'top-level')
      : `${actualParent ?? 'none'} (expected ${expectedParent ?? 'none'})`;
  return `${label} → ${detail.key}: ${detail.status}, ${parent}${planned.sampleNote ?? ''}, ${detail.labels.length} labels, ${comments}/${planned.comments.length} comments`;
}
