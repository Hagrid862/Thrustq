import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  checkToken,
  FatalError,
  formatReport,
  formatUnreadable,
  formatVerify,
  hasFailed,
  type ImportOptions,
  PreflightError,
  parseBaseUrl,
  parseMapping,
  preflight,
  prepare,
  runImport,
  runVerify,
  ThrustqClient,
} from '../../import-core/src/index.ts';
import {
  checkLinearKey,
  LinearClient,
  type LinearData,
  parseLinearUrl,
  readLinear,
  withOutsidePlaces,
} from './linear.ts';
import { linearSource, outsideParents } from './source.ts';

const USAGE = `Imports a Linear workspace into Thrustq, once and safely to repeat (#454).

  LINEAR_API_KEY=lin_api_… THRUSTQ_URL=https://thrustq.example.com THRUSTQ_TOKEN=tq_pat_… \\
    node scripts/import-linear/src/main.ts [--dry-run | --verify] [options]

Options:
  --dry-run          Print what would be done, write nothing (a Read only token is enough)
  --verify           Compare Thrustq with Linear and list differences (a Read only token is enough)
  --limit N          Only the first N issues (a parent always comes before its sub-issues). Linear is still read in full
                     first, every time, so a trial is not quicker to start on a big workspace
  --team KEY         Only the issues of this Linear team (its key, for example ENG). Repeat it for more teams.
                     Default: every team the key can see
  --include-private-teams
                     Import the issues of private teams too. Without it they are left out and counted: in Thrustq
                     everyone who sees the project reads them
  --workspace ID     The Thrustq workspace (default: the one of the token's person)
  --mapping FILE     The Linear team or project to Thrustq project file (default: mapping.json next to this script)
  --sample N         With --verify, how many issues to list by hand (default 20)

Both keys are read from the environment only (LINEAR_API_KEY, THRUSTQ_TOKEN), never from an argument, and never printed.
LINEAR_API_URL is for a fake Linear server on this machine (http://127.0.0.1:PORT/graphql); leave it unset for Linear.`;

const DEFAULT_MAPPING = fileURLToPath(new URL('../mapping.json', import.meta.url));

function positive(name: string, value: string | undefined): number | null {
  if (value === undefined) return null;
  if (!/^[1-9][0-9]{0,6}$/.test(value)) throw new Error(`${name} must be a whole number of 1 or more`);
  return Number(value);
}

/** What `main` talks to: `fetch` for Thrustq and for Linear. Replaced in tests. */
export interface Connections {
  readonly fetch?: typeof fetch;
  readonly linearFetch?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
}

/**
 * The mapping names a Linear team or project that the workspace does not have: almost always a typo. The project names
 * come from the issues that were read, and with `--team` (`onlyTeams`) those are the issues of the chosen teams only: a
 * project of another team would be called a typo, so nothing is judged then.
 */
export function mappingWarnings(mappingKeys: readonly string[], data: LinearData, onlyTeams = false): string[] {
  if (onlyTeams) return [];
  const names = new Set<string>();
  for (const team of data.teams) {
    names.add(team.key.toLowerCase());
    names.add(team.name.toLowerCase());
  }
  // Of every issue Linear listed: a project whose issues are all in the trash or unreadable is not a typo.
  for (const project of data.projects) names.add(project.toLowerCase());
  return mappingKeys
    .filter((key) => !names.has(key.toLowerCase()))
    .map((key) => `warning: the mapping has "${key}", but no Linear team or project with issues is called that`);
}

export async function main(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  write: (line: string) => void,
  connections: Connections = {},
): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      'dry-run': { type: 'boolean' },
      verify: { type: 'boolean' },
      limit: { type: 'string' },
      team: { type: 'string', multiple: true },
      'include-private-teams': { type: 'boolean' },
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
  for (const team of values.team ?? []) {
    if (!/^[A-Za-z][A-Za-z0-9]{0,9}$/.test(team)) throw new Error('--team must be the key of a Linear team (ENG)');
  }
  const token = checkToken(env.THRUSTQ_TOKEN);
  const baseUrl = parseBaseUrl(env.THRUSTQ_URL ?? '');
  const linearKey = checkLinearKey(env.LINEAR_API_KEY);
  const linear = new LinearClient({
    url: parseLinearUrl(env.LINEAR_API_URL),
    apiKey: linearKey,
    fetch: connections.linearFetch,
    sleep: connections.sleep,
  });
  const client = new ThrustqClient({ baseUrl, token, fetch: connections.fetch, sleep: connections.sleep });
  // Every line goes out without either key, whatever text it came from (a Linear description may hold one by mistake).
  const clean = (line: string): string => client.scrub(linear.scrub(line));
  try {
    const mapping = parseMapping(JSON.parse(await readFile(values.mapping ?? DEFAULT_MAPPING, 'utf8')));
    // Before Linear is read, which can take long: a bad token or mapping is told at once.
    await preflight(client, mapping, {
      workspaceId: values.workspace ?? null,
      mode: values.verify ? 'verify' : values['dry-run'] ? 'dry-run' : 'import',
    });
    write('Reading Linear…');
    const teams = values.team === undefined || values.team.length === 0 ? null : values.team;
    const sourceOptions = { privateTeams: values['include-private-teams'] === true };
    const data = await withOutsidePlaces(linear, await readLinear(linear, teams), (read) =>
      outsideParents(read, mapping, sourceOptions),
    );
    for (const line of mappingWarnings(Object.keys(mapping.projects), data, teams !== null)) write(clean(line));
    const { source, notes } = linearSource(data, mapping, sourceOptions);
    const options: ImportOptions = {
      dryRun: values['dry-run'] === true,
      limit,
      workspaceId: values.workspace ?? null,
    };
    const deps = { client, mapping, out: (line: string) => write(clean(line)) };
    if (values.verify) {
      const result = await runVerify(await prepare(source, options, deps), sample);
      for (const line of formatVerify(result)) write(clean(line));
      for (const line of formatUnreadable('Linear', [...data.unreadable, ...result.leftOut])) write(clean(line));
      return result.mismatches.length === 0 && data.unreadable.length === 0 && result.leftOut.length === 0 ? 0 : 1;
    }
    const report = await runImport(source, options, deps);
    for (const line of formatReport(report)) write(clean(line));
    if (notes.length > 0) {
      write(clean('Linear data Thrustq has no place for (kept in the description header where it says so):'));
      for (const line of notes) write(clean(line));
    }
    for (const line of formatUnreadable('Linear', [...data.unreadable, ...report.leftOut])) write(clean(line));
    return hasFailed(report) || data.unreadable.length > 0 || report.leftOut.length > 0 ? 1 : 0;
  } catch (error) {
    if (error instanceof PreflightError || error instanceof FatalError) {
      write(clean(error.message));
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
      // The message of an error from this script never holds a key (the clients scrub them); scrub again to be sure.
      let message = error instanceof Error ? error.message : 'failed';
      for (const secret of [process.env.THRUSTQ_TOKEN, process.env.LINEAR_API_KEY]) {
        if (secret) message = message.split(secret).join('…');
      }
      console.error(`import-linear: ${message}`);
      process.exitCode = 1;
    },
  );
}
