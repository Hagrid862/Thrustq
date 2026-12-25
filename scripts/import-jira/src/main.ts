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
  checkJiraEmail,
  checkJiraToken,
  JiraClient,
  type JiraData,
  type JiraScope,
  parseJiraUrl,
  readJira,
} from './jira.ts';
import { jiraSource } from './source.ts';

const USAGE = `Imports the issues of a Jira Cloud site into Thrustq, once and safely to repeat (#458).

  JIRA_URL=https://acme.atlassian.net JIRA_EMAIL=you@example.com JIRA_API_TOKEN=… \\
  THRUSTQ_URL=https://thrustq.example.com THRUSTQ_TOKEN=tq_pat_… \\
    node scripts/import-jira/src/main.ts [--dry-run | --verify] [options]

Options:
  --dry-run          Print what would be done, write nothing (a Read only token is enough)
  --verify           Compare Thrustq with Jira and list differences (a Read only token is enough)
  --limit N          Only the first N issues (a parent always comes before its sub-issues). Jira is still read in full
                     first, every time, so a trial is not quicker to start on a big site
  --project KEY      Only the issues of this Jira project (its key, for example PLAT). Repeat it for more projects.
                     Default: every project the account can see
  --jql QUERY        Only the issues this JQL query finds (for example 'project = PLAT AND created >= 2026-01-01').
                     Not together with --project. Jira refuses a query with no limit, so it needs a clause like project
  --include-restricted-comments
                     Import the comments for a role or a group, and the internal notes of a service project. Without it
                     they are left out and counted: in Thrustq everyone who sees the project reads them
  --workspace ID     The Thrustq workspace (default: the one of the token's person)
  --mapping FILE     The Jira project to Thrustq project file (default: mapping.json next to this script)
  --sample N         With --verify, how many issues to list by hand (default 20)

The email and the API token are read from the environment only (JIRA_EMAIL, JIRA_API_TOKEN, THRUSTQ_TOKEN), never from
an argument, and never printed. JIRA_URL is the address of the site; it must be https (http only for a fake Jira server
on this machine).`;

const DEFAULT_MAPPING = fileURLToPath(new URL('../mapping.json', import.meta.url));

function positive(name: string, value: string | undefined): number | null {
  if (value === undefined) return null;
  if (!/^[1-9][0-9]{0,6}$/.test(value)) throw new Error(`${name} must be a whole number of 1 or more`);
  return Number(value);
}

/** What `main` talks to: `fetch` for Thrustq and for Jira. Replaced in tests. */
export interface Connections {
  readonly fetch?: typeof fetch;
  readonly jiraFetch?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
}

/**
 * The mapping names a Jira project (by key or by name) that the account does not see: almost always a typo, and the
 * issues of that project would go to Triage. The list is every project of the site, so `--project` and `--jql` do not
 * change it.
 */
export function mappingWarnings(mappingKeys: readonly string[], data: JiraData): string[] {
  const names = new Set<string>();
  for (const project of data.projects) {
    names.add(project.key.toLowerCase());
    names.add(project.name.toLowerCase());
  }
  return mappingKeys
    .filter((key) => !names.has(key.toLowerCase()))
    .map((key) => `warning: the mapping has "${key}", but no Jira project the account sees has that key or name`);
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
      project: { type: 'string', multiple: true },
      jql: { type: 'string' },
      'include-restricted-comments': { type: 'boolean' },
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
  for (const project of values.project ?? []) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,9}$/.test(project))
      throw new Error('--project must be the key of a Jira project (PLAT)');
  }
  if (values.jql !== undefined && values.jql.trim() === '') throw new Error('--jql must be a JQL query');
  if (values.jql !== undefined && (values.project ?? []).length > 0)
    throw new Error('Use --project or --jql, not both: a JQL query can name the projects itself');
  const token = checkToken(env.THRUSTQ_TOKEN);
  const baseUrl = parseBaseUrl(env.THRUSTQ_URL ?? '');
  const jiraUrl = parseJiraUrl(env.JIRA_URL);
  const email = checkJiraEmail(env.JIRA_EMAIL);
  const apiToken = checkJiraToken(env.JIRA_API_TOKEN);
  const jira = new JiraClient({
    baseUrl: jiraUrl,
    email,
    apiToken,
    fetch: connections.jiraFetch,
    sleep: connections.sleep,
  });
  const client = new ThrustqClient({ baseUrl, token, fetch: connections.fetch, sleep: connections.sleep });
  // Every line goes out without any of the secrets, whatever text it came from (a Jira description may hold one by mistake).
  const clean = (line: string): string => client.scrub(jira.scrub(line));
  try {
    const mapping = parseMapping(JSON.parse(await readFile(values.mapping ?? DEFAULT_MAPPING, 'utf8')));
    // Before Jira is read, which can take long: a bad token or mapping is told at once.
    await preflight(client, mapping, {
      workspaceId: values.workspace ?? null,
      mode: values.verify ? 'verify' : values['dry-run'] ? 'dry-run' : 'import',
    });
    write('Reading Jira…');
    const scope: JiraScope = {
      projects: values.project === undefined || values.project.length === 0 ? null : values.project,
      jql: values.jql?.trim() ?? null,
    };
    const data = await readJira(jira, jiraUrl, scope);
    for (const line of mappingWarnings(Object.keys(mapping.projects), data)) write(clean(line));
    const { source, notes } = jiraSource(data, mapping, {
      restrictedComments: values['include-restricted-comments'] === true,
    });
    const options: ImportOptions = {
      dryRun: values['dry-run'] === true,
      limit,
      workspaceId: values.workspace ?? null,
    };
    const deps = { client, mapping, out: (line: string) => write(clean(line)) };
    if (values.verify) {
      const result = await runVerify(await prepare(source, options, deps), sample);
      for (const line of formatVerify(result)) write(clean(line));
      for (const line of formatUnreadable('Jira', [...data.unreadable, ...result.leftOut])) write(clean(line));
      return result.mismatches.length === 0 && data.unreadable.length === 0 ? 0 : 1;
    }
    const report = await runImport(source, options, deps);
    for (const line of formatReport(report)) write(clean(line));
    if (notes.length > 0) {
      write(clean('Jira data Thrustq has no place for (kept in the description header where it says so):'));
      for (const line of notes) write(clean(line));
    }
    for (const line of formatUnreadable('Jira', [...data.unreadable, ...report.leftOut])) write(clean(line));
    return hasFailed(report) || data.unreadable.length > 0 ? 1 : 0;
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
      // The message of an error from this script never holds a secret (the clients scrub them); scrub again to be sure.
      let message = error instanceof Error ? error.message : 'failed';
      for (const secret of [process.env.THRUSTQ_TOKEN, process.env.JIRA_API_TOKEN, process.env.JIRA_EMAIL]) {
        if (secret) message = message.split(secret).join('…');
      }
      console.error(`import-jira: ${message}`);
      process.exitCode = 1;
    },
  );
}
