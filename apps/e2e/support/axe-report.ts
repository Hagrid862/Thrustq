import type AxeBuilder from '@axe-core/playwright';

type AxeResults = Awaited<ReturnType<AxeBuilder['analyze']>>;
export type Violation = AxeResults['violations'][number];

/** The impacts that fail a test: the "no serious or critical axe findings" bar of docs/design/accessibility.md. */
export const failingImpacts: ReadonlySet<string> = new Set(['serious', 'critical']);

export type Theme = 'light' | 'dark';

/** The violations that fail a test. Minor and moderate ones are kept out: they are reviewed in the checklist. */
export function failingViolations(results: Pick<AxeResults, 'violations'>): Violation[] {
  return results.violations.filter((violation) => violation.impact != null && failingImpacts.has(violation.impact));
}

/** One finding as text: the rule, how bad it is, where, the elements and what to read next. */
export function describeViolation(screen: string, theme: Theme, violation: Violation): string {
  const nodes = violation.nodes
    .map(
      (node) =>
        `    ${node.target.join(' ')}\n      ${node.html.slice(0, 160)}\n      ${node.failureSummary?.replace(/\n/g, '\n      ') ?? ''}`,
    )
    .join('\n');
  return [
    `[${violation.impact}] ${violation.id} on "${screen}" (${theme}): ${violation.help}`,
    nodes,
    `    ${violation.helpUrl}`,
  ].join('\n');
}
