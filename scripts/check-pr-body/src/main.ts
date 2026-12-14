import { pathToFileURL } from 'node:url';
import { checkPullRequestBody, FAILURE_MESSAGE } from './check.ts';

// Reads the pull request body from the environment (`PR_BODY`), never from an argument or an interpolated shell line:
// the body is text from whoever opened the pull request. Exit code 0 when it names an issue, 1 when it does not.
export function main(env: Record<string, string | undefined>, log: (line: string) => void): number {
  const verdict = checkPullRequestBody(env.PR_BODY ?? '');
  if (verdict.ok) {
    log(`Pull request check passed: ${verdict.found}.`);
    return 0;
  }
  log(FAILURE_MESSAGE);
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.env, (line) => console.log(line));
}
