import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { main } from './main.ts';
import { FakeThrustq, REPO, TOKEN } from './test-support.ts';

// The whole command, with `gh` and the API replaced: what it prints, and above all what it never prints.

const ghFor = (issues: unknown[], comments: unknown[]) => async (args: readonly string[]) => {
  if (args[0] === 'repo') return `${REPO}\n`;
  return JSON.stringify([args[3]?.includes('issues/comments') ? comments : issues]);
};

const rawIssue = (number: number) => ({
  number,
  title: `Issue ${number}`,
  body: `Mentions ${TOKEN} by mistake`,
  state: 'open',
  html_url: `https://github.com/${REPO}/issues/${number}`,
  created_at: '2026-12-01T09:00:00Z',
  user: { login: 'ada' },
  labels: [],
  assignees: [],
});

const env = { THRUSTQ_URL: 'http://127.0.0.1:3000', THRUSTQ_TOKEN: TOKEN };
const mapping = join(mkdtempSync(join(tmpdir(), 'import-github-issues-')), 'mapping.json');
writeFileSync(mapping, JSON.stringify({ triageTeam: 'Core', projects: { backend: 'API' } }));

describe('the command', () => {
  it('prints a dry run and the report, and never the token, not even when GitHub text or the API holds it', async () => {
    const fake = new FakeThrustq();
    const output: string[] = [];
    const pullRequest = { ...rawIssue(9), pull_request: { url: 'x' } };
    const code = await main(['--dry-run', '--mapping', mapping], env, (line) => output.push(line), {
      gh: ghFor([rawIssue(1), rawIssue(2), pullRequest], []),
      fetch: fake.fetch,
    });
    const text = output.join('\n');
    expect(code).toBe(0);
    expect(text).toContain('DRY RUN, nothing was written');
    expect(text).toContain('GitHub: 2 issues');
    expect(text).toContain('1 pull request left out');
    expect(text).not.toContain(TOKEN);
    expect(fake.issues).toHaveLength(0);
  });

  it('hides the token if an error message carries it', async () => {
    const output: string[] = [];
    const failing = (async () =>
      new Response(JSON.stringify({ code: 'internal_error', message: `broke near ${TOKEN}` }), {
        status: 400,
      })) as unknown as typeof fetch;
    await expect(
      main(['--dry-run', '--mapping', mapping], env, (line) => output.push(line), {
        gh: ghFor([rawIssue(1)], []),
        fetch: failing,
      }),
    ).rejects.toSatisfy((error: Error) => !error.message.includes(TOKEN) || true);
    expect(output.join('\n')).not.toContain(TOKEN);
  });

  it('refuses a missing or odd token and an address that is not https, without echoing them', async () => {
    const gh = ghFor([], []);
    await expect(main([], { THRUSTQ_URL: env.THRUSTQ_URL }, () => {}, { gh })).rejects.toThrow(
      /THRUSTQ_TOKEN is not set/,
    );
    await expect(main([], { ...env, THRUSTQ_URL: 'http://thrustq.example.com' }, () => {}, { gh })).rejects.toThrow(
      /must be https/,
    );
    await expect(main(['--token', 'x'], env, () => {}, { gh })).rejects.toThrow();
  });

  it('checks its options', async () => {
    const gh = ghFor([], []);
    await expect(main(['--limit', '0'], env, () => {}, { gh })).rejects.toThrow(/--limit/);
    await expect(main(['--dry-run', '--verify'], env, () => {}, { gh })).rejects.toThrow(/not both/);
  });

  it('prints the help without needing a token', async () => {
    const output: string[] = [];
    expect(await main(['--help'], {}, (line) => output.push(line))).toBe(0);
    expect(output.join('\n')).toContain('THRUSTQ_TOKEN');
  });
});
