import type { Report } from './run.ts';
import type { VerifyResult } from './verify.ts';

const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`;

/** The summary at the end of a run: counts, and every failure. */
export function formatReport(report: Report): string[] {
  const would = report.dryRun;
  const lines = [
    '',
    `${would ? 'DRY RUN, nothing was written. ' : ''}Import of ${report.from} into ${report.workspace}`,
    report.sourceSummary,
    `In scope: ${plural(report.scope, 'issue')}`,
    `Issues:   ${report.issues.created} ${would ? 'would be created' : 'created'}, ${report.issues.skipped} skipped (already imported), ${report.issues.failed} failed`,
    `Comments: ${report.comments.created} ${would ? 'would be created' : 'created'}, ${report.comments.skipped} skipped (already imported), ${report.comments.failed} failed`,
    `Labels:   ${report.labels.created} ${would ? 'would be created' : 'created'}, ${report.labels.existing} already there, ${report.labels.failed} failed`,
    `Sub-issues among the new issues: ${report.subIssues}`,
  ];
  if (report.apart > 0) {
    lines.push(
      `Top-level, not sub-issues, as the mapping gives them another project than their parent: ${report.apart}`,
    );
  }
  const { relations } = report;
  if (relations.created + relations.skipped + relations.failed + relations.missing > 0) {
    const missing =
      relations.missing > 0
        ? `, ${relations.missing} not ${would ? 'to be made' : 'made'} (the other issue is not in Thrustq)`
        : '';
    lines.push(
      `Relations: ${relations.created} ${would ? 'would be created' : 'created'}, ${relations.skipped} skipped (already there), ${relations.failed} failed${missing}`,
    );
  }
  const { statuses, estimates } = report;
  if (statuses.made + statuses.notMade > 0) {
    lines.push(
      `Team statuses: ${statuses.made} ${would ? 'would be made' : 'made'}, ${statuses.notMade} not made (those issues keep the category${statuses.why ? `: ${statuses.why}` : ''})`,
    );
  }
  if (estimates.set + estimates.left > 0) {
    lines.push(
      `Estimates of new issues: ${estimates.set} ${would ? 'would be set' : 'set'}, ${estimates.left} in the header only (not on the team's scale)`,
    );
  }
  if (report.labelsAttached > 0) {
    lines.push(
      `Labels ${would ? 'that would be added' : 'added'} to issues of an earlier run: ${report.labelsAttached}`,
    );
  }
  if (report.differing > 0) {
    lines.push(
      `Already imported, but different from ${report.source}: ${report.differing}. A run does not update them; --verify lists the differences`,
    );
  }
  if (report.droppedLinks.length > 0) {
    lines.push(
      `Parent links ${report.source} has that Thrustq's one level cannot keep (the parent is in the description header): ${report.droppedLinks.length}`,
    );
  }
  if (report.byProject.size > 0) {
    lines.push('New issues by project:');
    for (const [name, count] of [...report.byProject].sort(([a], [b]) => a.localeCompare(b)))
      lines.push(`  ${name}: ${count}`);
  }
  if (report.failures.length > 0) {
    lines.push(`Failures (${report.failures.length}):`);
    for (const failure of report.failures) lines.push(`  ${failure.what}: ${failure.message}`);
  }
  if (report.aborted) lines.push(`STOPPED: ${report.aborted}`);
  return lines;
}

export const hasFailed = (report: Report): boolean => report.aborted !== null || report.failures.length > 0;

export function formatVerify(result: VerifyResult): string[] {
  const lines = [
    '',
    `Checked ${plural(result.checked, 'issue')} against ${result.source}: ${result.mismatches.length === 0 ? 'all match' : `${plural(result.mismatches.length, 'mismatch', 'mismatches')}`}`,
  ];
  for (const mismatch of result.mismatches) lines.push(`  ${mismatch.issue} ${mismatch.problem}`);
  if (result.untold.length > 0) {
    lines.push(`Project not checked, and not counted as a mismatch (${result.untold.length}):`);
    for (const entry of result.untold) lines.push(`  ${entry.issue} ${entry.problem}`);
  }
  if (result.sample.length > 0) {
    lines.push(`Sample of ${result.sample.length} issues with sub-issue links:`);
    for (const line of result.sample) lines.push(`  ${line}`);
  }
  return lines;
}
