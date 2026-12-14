import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { currentRepo, type Gh, readGitHub, runGh } from './github.ts';
import { FatalError, type ImportOptions, PreflightError, prepare, runImport } from './import.ts';
import { parseMapping } from './plan.ts';
import { formatReport, formatVerify, hasFailed } from './report.ts';
import { checkToken, parseBaseUrl, ThrustqClient } from './thrustq.ts';
import { runVerify } from './verify.ts';

const USAGE = `Imports the GitHub issues of a repository into Thrustq, once and safely to repeat (#407).

  THRUSTQ_URL=https://thrustq.example.com THRUSTQ_TOKEN=tq_pat_… \\
    node scripts/import-github-issues/src/main.ts [--dry-run | --verify] [options]

Options:
  --dry-run          Print what would be done, write nothing (a Read only token is enough)
  --verify           Compare Thrustq with GitHub and list differences (a Read only token is enough)
  --limit N          Only the first N issues (a parent always comes before its sub-issues)
  --repo owner/name  The repository (default: the one of the current directory, from gh)
  --workspace ID     The workspace (default: the one of the token's person)
  --mapping FILE     The label-to-project file (default: mapping.json next to this script)
  --sample N         With --verify, how many issues to list by hand (default 20)

The token is read from THRUSTQ_TOKEN only, never from an argument. GitHub is read with \`gh\` (log in with gh auth login).`;

const DEFAULT_MAPPING = fileURLToPath(new URL('../mapping.json', import.meta.url));

function positive(name: string, value: string | undefined): number | null {
  if (value === undefined) return null;
  if (!/^[1-9][0-9]{0,6}$/.test(value)) throw new Error(`${name} must be a whole number of 1 or more`);
  return Number(value);
}

/** What `main` talks to: `gh` and `fetch`. Replaced in tests. */
export interface Connections {
  readonly gh: Gh;
  readonly fetch?: typeof fetch;
}

export async function main(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  write: (line: string) => void,
  connections: Connections = { gh: runGh },
): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      'dry-run': { type: 'boolean' },
      verify: { type: 'boolean' },
      limit: { type: 'string' },
      repo: { type: 'string' },
      workspace: { type: 'string' },
      mapping: { type: 'string' },
      sample: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
    strict: true,
  });
  if (values.help) {
    write(USAGE);
    return 0;
  }
  if (values['dry-run'] && values.verify) throw new Error('Use --dry-run or --verify, not both');
  const limit = positive('--limit', values.limit);
  const sample = positive('--sample', values.sample) ?? 20;
  const token = checkToken(env.THRUSTQ_TOKEN);
  const baseUrl = parseBaseUrl(env.THRUSTQ_URL ?? '');
  const client = new ThrustqClient({ baseUrl, token, fetch: connections.fetch });
  try {
    const mapping = parseMapping(JSON.parse(await readFile(values.mapping ?? DEFAULT_MAPPING, 'utf8')));
    const repo = values.repo ?? (await currentRepo(connections.gh));
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('--repo must look like owner/name');
    write(`Reading ${repo} from GitHub…`);
    const data = await readGitHub(connections.gh, repo);
    const options: ImportOptions = {
      repo,
      dryRun: values['dry-run'] === true,
      limit,
      workspaceId: values.workspace ?? null,
    };
    const deps = { client, data, mapping, out: (line: string) => write(client.scrub(line)) };
    if (values.verify) {
      const result = await runVerify(await prepare(options, deps), sample);
      for (const line of formatVerify(result)) write(client.scrub(line));
      return result.mismatches.length === 0 ? 0 : 1;
    }
    const report = await runImport(options, deps);
    for (const line of formatReport(report)) write(client.scrub(line));
    return hasFailed(report) ? 1 : 0;
  } catch (error) {
    if (error instanceof PreflightError || error instanceof FatalError) {
      write(client.scrub(error.message));
      return 1;
    }
    throw error;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2), process.env, (line) => console.log(line)).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      // The message of an error from this script never holds the token (the client scrubs it); stay with the message.
      const token = process.env.THRUSTQ_TOKEN ?? '';
      const message = error instanceof Error ? error.message : 'failed';
      console.error(`import-github-issues: ${token ? message.split(token).join('tq_pat_…') : message}`);
      process.exitCode = 1;
    },
  );
}
