import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FIXTURES } from './fake-jira.ts';
import { main } from './main.ts';
import { FAKE_JIRA_EMAIL, FAKE_JIRA_TOKEN, FakeThrustq, startFakeJira, TOKEN } from './test-support.ts';

// The whole command: the fake Jira server over HTTP, the in-memory Thrustq, what it prints, and above all what it never
// prints.

let jira: Awaited<ReturnType<typeof startFakeJira>>;
beforeAll(async () => {
  jira = await startFakeJira();
});
afterAll(() => jira.close());

const mapping = join(FIXTURES, 'mapping.json');
const env = (): NodeJS.ProcessEnv => ({
  THRUSTQ_URL: 'http://127.0.0.1:3000',
  THRUSTQ_TOKEN: TOKEN,
  JIRA_URL: jira.url,
  JIRA_EMAIL: FAKE_JIRA_EMAIL,
  JIRA_API_TOKEN: FAKE_JIRA_TOKEN,
});
const run = async (argv: string[], fake = new FakeThrustq(), environment: NodeJS.ProcessEnv = env()) => {
  const output: string[] = [];
  const code = await main(argv, environment, (line) => output.push(line), { fetch: fake.fetch, sleep: async () => {} });
  return { code, text: output.join('\n'), fake };
};

describe('the command', () => {
  it('prints a dry run, the report and what it could not map, and writes nothing', async () => {
    const { code, text, fake } = await run(['--dry-run', '--mapping', mapping]);
    expect(code).toBe(0);
    expect(text).toContain('DRY RUN, nothing was written');
    expect(text).toContain('Jira: 13 issues in 3 projects');
    expect(text).toContain('Jira data Thrustq has no place for');
    expect(text).toContain('Issues with an assignee: 4.');
    expect(fake.issues).toHaveLength(0);
  });

  it('imports, and a second run says nothing was created', async () => {
    const fake = new FakeThrustq();
    const first = await run(['--mapping', mapping], fake);
    expect(first.code).toBe(0);
    expect(first.text).toContain('Issues:   13 created, 0 skipped (already imported), 0 failed');
    const second = await run(['--mapping', mapping], fake);
    expect(second.code).toBe(0);
    expect(second.text).toContain('Issues:   0 created, 13 skipped (already imported), 0 failed');
    expect(second.text).toContain('Comments: 0 created, 14 skipped (already imported), 0 failed');
    expect(fake.issues).toHaveLength(13);
    const verify = await run(['--verify', '--mapping', mapping], fake);
    expect(verify.code).toBe(0);
    expect(verify.text).toContain('Checked 13 issues against Jira: all match');
  });

  it('takes one project with --project, a query with --jql, and a few issues with --limit', async () => {
    const project = await run(['--dry-run', '--project', 'mob', '--mapping', mapping]);
    expect(project.text).toContain('Jira: 4 issues in 1 project');
    const query = await run(['--dry-run', '--jql', 'project = OPS', '--mapping', mapping]);
    expect(query.text).toContain('Jira: 1 issue in 1 project');
    const limited = await run(['--dry-run', '--limit', '3', '--mapping', mapping]);
    expect(limited.text).toContain('In scope: 3 issues');
    const missing = await run(['--dry-run', '--project', 'NOPE', '--mapping', mapping]);
    expect(missing.code).toBe(1);
    expect(missing.text).toContain('no Jira project with the key NOPE');
  });

  it('leaves comments with restricted visibility out unless asked, and counts them', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'import-jira-restricted-'));
    cpSync(FIXTURES, dir, { recursive: true });
    const file = join(dir, 'search-1.json');
    const page = JSON.parse(readFileSync(file, 'utf8'));
    const comments = page.issues.flatMap(
      (entry: { fields: { comment?: { comments: Record<string, unknown>[] } } }) =>
        entry.fields.comment?.comments ?? [],
    );
    const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
    const body = (text: string) => ({ type: 'doc', version: 1, content: [paragraph(text)] });
    Object.assign(comments[0], { body: body('ROLEONLY'), visibility: { type: 'role', value: 'Administrators' } });
    Object.assign(comments[1], { body: body('INTERNALNOTE'), jsdPublic: false });
    writeFileSync(file, JSON.stringify(page));
    const server = await startFakeJira({ dir: `${dir}/` });
    const environment = { ...env(), JIRA_URL: server.url };
    const written = (fake: FakeThrustq) => JSON.stringify(fake.issues);
    try {
      const left = await run(['--mapping', mapping], new FakeThrustq(), environment);
      expect(left.code).toBe(0);
      expect(left.text).toContain('Left out: 2 comments with restricted visibility');
      expect(left.text).toContain('--include-restricted-comments');
      expect(written(left.fake)).not.toMatch(/ROLEONLY|INTERNALNOTE/);
      const all = await run(['--mapping', mapping, '--include-restricted-comments'], new FakeThrustq(), environment);
      expect(written(all.fake)).toMatch(/ROLEONLY/);
      expect(written(all.fake)).toMatch(/INTERNALNOTE/);
      expect(all.text).not.toContain('Left out:');
    } finally {
      await server.close();
    }
  });

  it('warns about a mapping entry that no project of the site has, by key or by name', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'import-jira-')), 'mapping.json');
    writeFileSync(
      file,
      JSON.stringify({ triageTeam: 'Core', projects: { Platform: 'API', MOB: 'WEB', Platfrom: 'API' } }),
    );
    const { text } = await run(['--dry-run', '--mapping', file]);
    expect(text).toContain('warning: the mapping has "Platfrom"');
    expect(text).not.toContain('warning: the mapping has "Platform"');
    expect(text).not.toContain('warning: the mapping has "MOB"');
    // The list is the site's, so a project that --project leaves out is not called a typo.
    const one = await run(['--dry-run', '--project', 'OPS', '--mapping', file]);
    expect(one.text).not.toContain('warning: the mapping has "MOB"');
  });

  it('never prints the token, the email or the encoded pair, not even when Jira text or an error holds them', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'import-jira-fixtures-'));
    cpSync(FIXTURES, dir, { recursive: true });
    const first = join(dir, 'search-1.json');
    writeFileSync(
      first,
      readFileSync(first, 'utf8').replace(
        'Run build, lint and tests on every push.',
        `Secrets by mistake: ${FAKE_JIRA_TOKEN} ${FAKE_JIRA_EMAIL} ${TOKEN}`,
      ),
    );
    const leaky = await startFakeJira({ dir: `${dir}/` });
    try {
      const fake = new FakeThrustq();
      const { code, text } = await run(['--mapping', mapping], fake, { ...env(), JIRA_URL: leaky.url });
      expect(code).toBe(0);
      for (const secret of [FAKE_JIRA_TOKEN, FAKE_JIRA_EMAIL, TOKEN]) expect(text).not.toContain(secret);
      // A wrong token is a 401 from Jira, and the message carries neither it nor the email.
      const wrong = await run(['--dry-run', '--mapping', mapping], fake, {
        ...env(),
        JIRA_URL: leaky.url,
        JIRA_API_TOKEN: 'FAKE-wrong-token-wrongwrongwrong',
      }).catch((error: Error) => ({ code: -1, text: error.message }));
      expect(wrong.text).toContain('401');
      expect(wrong.text).not.toContain('wrongwrongwrong');
      expect(wrong.text).not.toContain(FAKE_JIRA_EMAIL);
    } finally {
      await leaky.close();
    }
  });

  it('refuses a missing or odd email, token or address, without echoing them', async () => {
    const base = env();
    await expect(run([], undefined, { ...base, JIRA_URL: undefined })).rejects.toThrow(/JIRA_URL is not set/);
    await expect(run([], undefined, { ...base, JIRA_EMAIL: undefined })).rejects.toThrow(/JIRA_EMAIL is not set/);
    await expect(run([], undefined, { ...base, JIRA_API_TOKEN: undefined })).rejects.toThrow(
      /JIRA_API_TOKEN is not set/,
    );
    const odd = await run([], undefined, { ...base, JIRA_API_TOKEN: 'secret value' }).catch((error: Error) => error);
    expect(odd).toBeInstanceOf(Error);
    expect((odd as Error).message).not.toContain('secret value');
    await expect(run([], undefined, { ...base, THRUSTQ_TOKEN: undefined })).rejects.toThrow(/THRUSTQ_TOKEN is not set/);
    await expect(run([], undefined, { ...base, JIRA_URL: 'http://acme.atlassian.net' })).rejects.toThrow(
      /must be https/,
    );
    await expect(run([], undefined, { ...base, THRUSTQ_URL: 'http://thrustq.example.com' })).rejects.toThrow(
      /must be https/,
    );
    // Nothing secret is taken from an argument.
    await expect(run(['--jira-token', FAKE_JIRA_TOKEN])).rejects.toThrow();
    await expect(run(['--token', TOKEN])).rejects.toThrow();
  });

  it('checks its options', async () => {
    await expect(run(['--limit', '0'])).rejects.toThrow(/--limit/);
    await expect(run(['--dry-run', '--verify'])).rejects.toThrow(/not both/);
    await expect(run(['--project', 'not a key'])).rejects.toThrow(/--project/);
    await expect(run(['--jql', '  '])).rejects.toThrow(/--jql/);
    await expect(run(['--project', 'PLAT', '--jql', 'project = PLAT'])).rejects.toThrow(/not both/);
  });

  it('prints the help without needing a token', async () => {
    const output: string[] = [];
    expect(await main(['--help'], {}, (line) => output.push(line))).toBe(0);
    expect(output.join('\n')).toContain('JIRA_API_TOKEN');
  });
});

describe('a bad token or mapping', () => {
  const nobody = () => {
    const file = join(mkdtempSync(join(tmpdir(), 'import-jira-')), 'mapping.json');
    writeFileSync(file, JSON.stringify({ triageTeam: 'Nobody', projects: {} }));
    return file;
  };
  const readOnly = () => {
    const fake = new FakeThrustq();
    fake.tokenScope = 'read';
    return fake;
  };

  it.each([
    ['a token Thrustq refuses', () => new FakeThrustq(), `${TOKEN}x`, () => mapping, 'does not accept THRUSTQ_TOKEN'],
    ['a token that can only read', readOnly, TOKEN, () => mapping, 'can only read'],
    ['a team that is not there', () => new FakeThrustq(), TOKEN, nobody, 'no team called "Nobody"'],
  ])('is told before Jira is read: %s', async (_name, thrustq, token, file, problem) => {
    jira.requests.length = 0;
    const { code, text } = await run(['--mapping', file()], thrustq(), { ...env(), THRUSTQ_TOKEN: token });
    expect(code).toBe(1);
    expect(text).toContain(problem);
    expect(jira.requests).toEqual([]);
  });
});

describe('what the preflight asks of the token', () => {
  it.each(['--dry-run', '--verify'])('lets a token that can only read %s', async (flag) => {
    const thrustq = new FakeThrustq();
    thrustq.tokenScope = 'read';
    jira.requests.length = 0;
    const { text } = await run([flag, '--mapping', mapping], thrustq);
    expect(text).not.toContain('can only read');
    expect(jira.requests).not.toEqual([]);
  });
});

describe('an issue that cannot be read', () => {
  it('is listed at the end of a run and of a verify, which then fail', async () => {
    const jiraFetch: typeof fetch = async (input, init) =>
      String(input).includes('/issue/PLAT-4/comment') ? new Response('{}', { status: 404 }) : fetch(input, init);
    const fake = new FakeThrustq();
    for (const [argv, expected] of [
      [[], 'Issues:   12 created'],
      [['--verify'], 'Checked 12 issues against Jira: all match'],
    ] as const) {
      const output: string[] = [];
      const code = await main([...argv, '--mapping', mapping], env(), (line) => output.push(line), {
        fetch: fake.fetch,
        jiraFetch,
        sleep: async () => {},
      });
      expect(code).toBe(1);
      expect(output.join('\n')).toContain(expected);
      expect(output.join('\n')).toMatch(
        /Could not be read from Jira, so left out \(1\)[\s\S]*\n {2}PLAT-4: Jira 404: /,
      );
    }
  });
});
