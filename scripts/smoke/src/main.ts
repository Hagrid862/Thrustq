import { fileURLToPath } from 'node:url';
import { formatResult, readSettings, runSmoke, summarise } from './smoke.ts';

const USAGE = `Post-deploy smoke test of a running Thrustq (#142). Sends a handful of requests and prints one line each.

  SMOKE_BASE_URL=https://thrustq.example.com pnpm smoke

Settings (environment variables):
  SMOKE_BASE_URL        Required. The origin where /api answers. In production that is the web domain: the API has
                        no public domain of its own and the web app forwards /api/* to it.
  SMOKE_WEB_URL         Optional. The web origin: checks that / answers, and that it forwards /api/health.
  SMOKE_EMAIL           Optional, off by default. Requests a sign-in email for this address, which SENDS A REAL EMAIL
                        and counts against the rate limits. The address must be allowed to sign in.
  SMOKE_SESSION_COOKIE  Optional, off by default. The value of the session cookie of a signed-in person (the token,
                        or name=token). Runs one POST /api/sync/pull. Read it with a prompt, not an argument:
                          read -rs SMOKE_SESSION_COOKIE && export SMOKE_SESSION_COOKIE

Exit code: 0 when every check that ran passed, 1 when one failed, 2 when the settings are wrong.
Nothing secret is printed: no cookie, no address, no response body.`;

/** The command, with its environment, output and network replaceable. Returns the exit code. */
export async function main(
  argv: readonly string[],
  env: Record<string, string | undefined>,
  write: (line: string) => void,
  fetchImpl: typeof fetch = fetch,
): Promise<number> {
  if (argv.includes('--help') || argv.includes('-h')) {
    write(USAGE);
    return 0;
  }
  const settings = readSettings(env);
  if ('problems' in settings) {
    for (const problem of settings.problems) write(`smoke: ${problem}`);
    write('smoke: see --help');
    return 2;
  }
  write(`smoke: API at ${settings.baseUrl.origin}${settings.webUrl ? `, web at ${settings.webUrl.origin}` : ''}`);
  if (settings.email) write('smoke: SMOKE_EMAIL is set: this run sends a real sign-in email');
  if (settings.cookie) write('smoke: SMOKE_SESSION_COOKIE is set: this run pulls the workspace of that session');
  const results = await runSmoke(settings, {
    fetch: fetchImpl,
    report: (result) => write(formatResult(result)),
  });
  write(summarise(results));
  return results.some((result) => result.status === 'fail') ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2), process.env, (line) => console.log(line)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      console.error(`smoke: ${error instanceof Error ? error.name : 'failed'}`);
      process.exitCode = 1;
    },
  );
}
