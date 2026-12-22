import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FIXTURES } from './fake-linear.ts';
import { main } from './main.ts';
import { FAKE_LINEAR_KEY, FakeThrustq, startFakeLinear, TOKEN } from './test-support.ts';

// The whole command: the fake Linear server over HTTP, the in-memory Thrustq, what it prints, and above all what it
// never prints.

let linear: Awaited<ReturnType<typeof startFakeLinear>>;
beforeAll(async () => {
  linear = await startFakeLinear();
});
afterAll(() => linear.close());

const mapping = join(FIXTURES, 'mapping.json');
const env = () => ({
  THRUSTQ_URL: 'http://127.0.0.1:3000',
  THRUSTQ_TOKEN: TOKEN,
  LINEAR_API_KEY: FAKE_LINEAR_KEY,
  LINEAR_API_URL: linear.url,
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
    expect(text).toContain('Linear: 9 issues in 2 teams');
    expect(text).toContain('Linear data Thrustq has no place for');
    expect(text).toContain('Issues with an assignee: 3.');
    expect(fake.issues).toHaveLength(0);
  });

  it('imports, and a second run says nothing was created', async () => {
    const fake = new FakeThrustq();
    const first = await run(['--mapping', mapping], fake);
    expect(first.code).toBe(0);
    expect(first.text).toContain('Issues:   9 created, 0 skipped (already imported), 0 failed');
    const second = await run(['--mapping', mapping], fake);
    expect(second.code).toBe(0);
    expect(second.text).toContain('Issues:   0 created, 9 skipped (already imported), 0 failed');
    expect(second.text).toContain('Comments: 0 created, 7 skipped (already imported), 0 failed');
    expect(fake.issues).toHaveLength(9);
    const verify = await run(['--verify', '--mapping', mapping], fake);
    expect(verify.code).toBe(0);
    expect(verify.text).toContain('Checked 9 issues against Linear: all match');
  });

  it('takes one team with --team and a few issues with --limit', async () => {
    const team = await run(['--dry-run', '--team', 'mob', '--mapping', mapping]);
    expect(team.text).toContain('Linear: 2 issues in 1 team');
    const limited = await run(['--dry-run', '--limit', '3', '--mapping', mapping]);
    expect(limited.text).toContain('In scope: 3 issues');
    const missing = await run(['--dry-run', '--team', 'NOPE', '--mapping', mapping]);
    expect(missing.code).toBe(1);
    expect(missing.text).toContain('no Linear team with the key NOPE');
  });

  it('leaves private teams out unless asked, and counts what it left out', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'import-linear-private-'));
    cpSync(FIXTURES, dir, { recursive: true });
    for (const name of ['issues-1.json', 'issues-2.json']) {
      const page = JSON.parse(readFileSync(join(dir, name), 'utf8'));
      for (const node of page.data.issues.nodes) if (node.team.key === 'MOB') node.team.private = true;
      writeFileSync(join(dir, name), JSON.stringify(page));
    }
    const server = await startFakeLinear({ dir: `${dir}/` });
    const environment = { ...env(), LINEAR_API_URL: server.url };
    try {
      const left = await run(['--mapping', mapping], new FakeThrustq(), environment);
      expect(left.code).toBe(0);
      expect(left.text).toContain('Left out: 2 issues (with 1 comment) of private teams (MOB)');
      expect(left.text).toContain('--include-private-teams');
      expect(left.fake.issues).toHaveLength(7);
      expect(left.fake.issues.map((entry) => entry.title)).not.toContain('App crashes on launch');
      const all = await run(['--mapping', mapping, '--include-private-teams'], new FakeThrustq(), environment);
      expect(all.fake.issues).toHaveLength(9);
      expect(all.text).not.toContain('Left out:');
    } finally {
      await server.close();
    }
  });

  it('warns about a mapping entry that no Linear team or project has', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'import-linear-')), 'mapping.json');
    writeFileSync(file, JSON.stringify({ triageTeam: 'Core', projects: { Platform: 'API', Platfrom: 'API' } }));
    const { text } = await run(['--dry-run', '--mapping', file]);
    expect(text).toContain('warning: the mapping has "Platfrom"');
    expect(text).not.toContain('warning: the mapping has "Platform"');
  });

  it('does not call a project of another team a typo when --team limits the issues read', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'import-linear-')), 'mapping.json');
    writeFileSync(file, JSON.stringify({ triageTeam: 'Core', projects: { 'Mobile app': 'WEB', Platfrom: 'API' } }));
    // "Mobile app" is a project of the MOB team, and only ENG is read.
    const team = await run(['--dry-run', '--team', 'ENG', '--mapping', file]);
    expect(team.text).not.toContain('warning: the mapping has');
    // Without --team the same file is checked, and the typo is found.
    const all = await run(['--dry-run', '--mapping', file]);
    expect(all.text).toContain('warning: the mapping has "Platfrom"');
    expect(all.text).not.toContain('warning: the mapping has "Mobile app"');
  });

  it('never prints either key, not even when Linear text or an error holds them', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'import-linear-fixtures-'));
    cpSync(FIXTURES, dir, { recursive: true });
    const first = join(dir, 'issues-1.json');
    writeFileSync(
      first,
      readFileSync(first, 'utf8').replace(
        'Run build, lint and tests on every push.',
        `Key by mistake: ${FAKE_LINEAR_KEY} and ${TOKEN}`,
      ),
    );
    const leaky = await startFakeLinear({ dir: `${dir}/` });
    try {
      const fake = new FakeThrustq();
      const { code, text } = await run(['--mapping', mapping], fake, { ...env(), LINEAR_API_URL: leaky.url });
      expect(code).toBe(0);
      expect(text).not.toContain(FAKE_LINEAR_KEY);
      expect(text).not.toContain(TOKEN);
      // A wrong key is a 401 from Linear, and the message does not carry the key.
      const wrongKey = await run(['--dry-run', '--mapping', mapping], fake, {
        ...env(),
        LINEAR_API_URL: leaky.url,
        LINEAR_API_KEY: 'lin_api_wrongwrongwrongwrongwrongwrongwrong1',
      }).catch((error: Error) => ({ code: -1, text: error.message }));
      expect(wrongKey.text).not.toContain('wrongwrongwrong');
      expect(wrongKey.text).toContain('401');
    } finally {
      await leaky.close();
    }
  });

  it('refuses a missing or odd key or token and an address that is not https, without echoing them', async () => {
    const base = env();
    await expect(run([], undefined, { ...base, LINEAR_API_KEY: undefined })).rejects.toThrow(
      /LINEAR_API_KEY is not set/,
    );
    const odd = await run([], undefined, { ...base, LINEAR_API_KEY: 'secret-value' }).catch((error: Error) => error);
    expect(odd).toBeInstanceOf(Error);
    expect((odd as Error).message).not.toContain('secret-value');
    await expect(run([], undefined, { ...base, THRUSTQ_TOKEN: undefined })).rejects.toThrow(/THRUSTQ_TOKEN is not set/);
    await expect(run([], undefined, { ...base, LINEAR_API_URL: 'http://linear.example.com/graphql' })).rejects.toThrow(
      /must be https/,
    );
    await expect(run([], undefined, { ...base, THRUSTQ_URL: 'http://thrustq.example.com' })).rejects.toThrow(
      /must be https/,
    );
    // A key is never taken from an argument.
    await expect(run(['--linear-key', FAKE_LINEAR_KEY])).rejects.toThrow();
  });

  it('checks its options', async () => {
    await expect(run(['--limit', '0'])).rejects.toThrow(/--limit/);
    await expect(run(['--dry-run', '--verify'])).rejects.toThrow(/not both/);
    await expect(run(['--team', 'not a key'])).rejects.toThrow(/--team/);
  });

  it('prints the help without needing a key', async () => {
    const output: string[] = [];
    expect(await main(['--help'], {}, (line) => output.push(line))).toBe(0);
    expect(output.join('\n')).toContain('LINEAR_API_KEY');
  });
});

describe('a bad token or mapping', () => {
  const nobody = () => {
    const file = join(mkdtempSync(join(tmpdir(), 'import-linear-')), 'mapping.json');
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
  ])('is told before Linear is read: %s', async (_name, thrustq, token, file, problem) => {
    linear.requests.length = 0;
    const { code, text } = await run(['--mapping', file()], thrustq(), { ...env(), THRUSTQ_TOKEN: token });
    expect(code).toBe(1);
    expect(text).toContain(problem);
    expect(linear.requests).toEqual([]);
  });
});

describe('what the preflight asks of the token', () => {
  it.each(['--dry-run', '--verify'])('lets a token that can only read %s', async (flag) => {
    const thrustq = new FakeThrustq();
    thrustq.tokenScope = 'read';
    linear.requests.length = 0;
    const { text } = await run([flag, '--mapping', mapping], thrustq);
    expect(text).not.toContain('can only read');
    expect(linear.requests).not.toEqual([]);
  });
});

describe('a project whose issues are all in the trash', () => {
  it('is not called a typo of the mapping', async () => {
    const linearFetch: typeof fetch = async (input, init) => {
      const response = await fetch(input, init);
      if (!String(init?.body).includes('"operationName":"Issues"')) return response;
      const answer = (await response.json()) as { data: { issues: { nodes: { trashed: boolean }[] } } };
      for (const node of answer.data.issues.nodes) node.trashed = true;
      return new Response(JSON.stringify(answer), { status: 200 });
    };
    const output: string[] = [];
    await main(['--dry-run', '--mapping', mapping], env(), (line) => output.push(line), {
      fetch: new FakeThrustq().fetch,
      linearFetch,
      sleep: async () => {},
    });
    expect(output.join('\n')).toContain('Linear: 0 issues');
    expect(output.join('\n')).not.toContain('warning: the mapping has');
  });
});

describe('an issue that cannot be read', () => {
  it('is listed at the end of a run and of a verify, which then fail', async () => {
    const linearFetch: typeof fetch = async (input, init) =>
      String(init?.body).includes('"operationName":"IssueMore_comments"')
        ? new Response('{}', { status: 404 })
        : fetch(input, init);
    const fake = new FakeThrustq();
    for (const [argv, expected] of [
      [[], 'Issues:   6 created'],
      [['--verify'], 'Checked 6 issues against Linear: all match'],
    ] as const) {
      const output: string[] = [];
      const code = await main([...argv, '--mapping', mapping], env(), (line) => output.push(line), {
        fetch: fake.fetch,
        linearFetch,
        sleep: async () => {},
      });
      expect(code).toBe(1);
      expect(output.join('\n')).toContain(expected);
      // ENG-5 and ENG-6 would go where ENG-4 is: they are kept out with it.
      expect(output.join('\n')).toMatch(
        /Could not be read from Linear, so left out \(3\)[\s\S]*\n {2}ENG-4: Linear 404: IssueMore_comments[\s\S]*\n {2}ENG-5: left out: which project it belongs in cannot be told[\s\S]*\n {2}ENG-6: left out with its parent ENG-5/,
      );
    }
  });
});
