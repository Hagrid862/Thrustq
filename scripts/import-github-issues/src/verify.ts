import { type Context, loadExisting } from './import.ts';
import { clip, isImportOf, LABEL_NAME_MAX, type PlannedIssue } from './plan.ts';

// `--verify`: reads the workspace (a read token is enough) and compares every issue of the scope with what the plan says
// it should be: title, description, status, labels, parent and comments. It is how the owner checks a run, and how the
// sample of the pull request was taken.

export interface Mismatch {
  readonly number: number;
  readonly problem: string;
}

export interface VerifyResult {
  readonly checked: number;
  readonly mismatches: readonly Mismatch[];
  /** Evenly spaced issues that have a parent or sub-issues, as lines to read by hand. */
  readonly sample: readonly string[];
}

export async function runVerify(context: Context, sampleSize: number): Promise<VerifyResult> {
  const existing = await loadExisting(context);
  const mismatches: Mismatch[] = [];
  const lines: { number: number; line: string; structural: boolean }[] = [];
  const bad = (number: number, problem: string) => mismatches.push({ number, problem });

  for (const planned of context.scope) {
    const found = existing.get(planned.number);
    if (!found) {
      bad(planned.number, 'is not in Thrustq');
      continue;
    }
    const { detail } = found;
    if (detail.title !== planned.title) bad(planned.number, `title differs (${detail.key})`);
    if (detail.description !== planned.description) bad(planned.number, `description differs (${detail.key})`);
    if (detail.status !== planned.status)
      bad(planned.number, `status is ${detail.status}, expected ${planned.status} (${detail.key})`);
    const expectedLabels = [...new Set(planned.labels.map((name) => clip(name, LABEL_NAME_MAX).toLowerCase()))].sort();
    const actualLabels = detail.labels.map((label) => label.name.toLowerCase()).sort();
    if (expectedLabels.join('|') !== actualLabels.join('|')) {
      bad(
        planned.number,
        `labels are [${actualLabels.join(', ')}], expected [${expectedLabels.join(', ')}] (${detail.key})`,
      );
    }
    const expectedParent =
      planned.parentNumber === null
        ? null
        : (existing.get(planned.parentNumber)?.detail.key ?? `#${planned.parentNumber}?`);
    if ((detail.parent?.key ?? null) !== expectedParent) {
      bad(
        planned.number,
        `parent is ${detail.parent?.key ?? 'none'}, expected ${expectedParent ?? 'none'} (${detail.key})`,
      );
    }
    const missing = planned.comments.filter(
      (comment) => !found.comments.some((entry) => isImportOf(entry.body, comment)),
    );
    if (missing.length > 0)
      bad(planned.number, `${missing.length} of ${planned.comments.length} comments missing (${detail.key})`);
    lines.push({
      number: planned.number,
      line: describeSample(planned, detail.key, detail.parent?.key ?? null, expectedParent, found.comments.length),
      structural:
        planned.parentNumber !== null || context.plan.issues.some((other) => other.parentNumber === planned.number),
    });
  }

  const structural = lines.filter((entry) => entry.structural);
  const pool = structural.length >= sampleSize ? structural : lines;
  const step = pool.length / Math.max(1, Math.min(sampleSize, pool.length));
  const sample = Array.from(
    { length: Math.min(sampleSize, pool.length) },
    (_, index) => pool[Math.floor(index * step)]?.line ?? '',
  );
  return { checked: context.scope.length, mismatches, sample };
}

function describeSample(
  planned: PlannedIssue,
  key: string,
  actualParent: string | null,
  expectedParent: string | null,
  comments: number,
): string {
  const source = planned.source;
  const parent =
    actualParent === expectedParent
      ? (actualParent ?? 'top-level')
      : `${actualParent ?? 'none'} (expected ${expectedParent ?? 'none'})`;
  const chain = source.parentNumber === null ? '' : `, GitHub parent #${source.parentNumber}`;
  return `#${planned.number} → ${key}: ${planned.status}, ${parent}${chain}, ${planned.labels.length} labels, ${comments}/${planned.comments.length} comments`;
}
