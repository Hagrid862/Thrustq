// The rule of the pull request check (#408): a pull request says which issue it is for.
//
// Three things count:
// - a Thrustq key such as `WEB-42` (2 to 5 capital letters, a dash, digits): the project prefix and the number;
// - a GitHub reference with a keyword (`Closes #12`, `Fixes #12`, `Resolves #12`, `Part of #12`), so nothing breaks
//   before the day planning moves to Thrustq;
// - the words `No issue`, for a change that has none (a typo, a dependency bump).
//
// The key pattern is deliberately simple. It also matches `UTF-8` or `SHA-256`: a body that mentions one of those
// passes without naming an issue. The check is a reminder, not a gate on the truth; the reviewer reads the body.

const THRUSTQ_KEY = /(?<![A-Za-z0-9_-])[A-Z]{2,5}-[0-9]+(?![A-Za-z0-9_-])/;
const GITHUB_REFERENCE = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|part of):?\s+(?:[\w.-]+\/[\w.-]+)?#[0-9]+\b/i;
const NO_ISSUE = /\bno issue\b/i;

export type Verdict = { ok: true; found: string } | { ok: false };

export function checkPullRequestBody(body: string): Verdict {
  const key = THRUSTQ_KEY.exec(body);
  if (key) return { ok: true, found: `Thrustq key ${key[0]}` };
  const reference = GITHUB_REFERENCE.exec(body);
  if (reference) return { ok: true, found: `GitHub reference "${reference[0]}"` };
  if (NO_ISSUE.test(body)) return { ok: true, found: '"No issue"' };
  return { ok: false };
}

export const FAILURE_MESSAGE = [
  'The pull request body names no issue.',
  'Add one of these to the body:',
  '  - the Thrustq key of the issue, for example `WEB-42` (put it in the title too)',
  '  - a GitHub reference: `Closes #123`, `Fixes #123` or `Part of #123`',
  '  - the words `No issue`, when there is none',
].join('\n');
