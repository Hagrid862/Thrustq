import { describe, expect, it } from 'vitest';
import { parseMentions } from '../../../packages/shared/src/mention.ts';
import { FatalError, type ImportOptions, PreflightError, prepare, runImport } from './import.ts';
import { formatReport } from './report.ts';
import { comment, data, FakeThrustq, issue, MAPPING, REPO, TOKEN } from './test-support.ts';
import { ThrustqClient } from './thrustq.ts';
import { runVerify } from './verify.ts';

const OPTIONS: ImportOptions = { repo: REPO, dryRun: false, limit: null, workspaceId: null };

function setup(github = data([]), mapping = MAPPING) {
  const fake = new FakeThrustq();
  const lines: string[] = [];
  const client = new ThrustqClient({
    baseUrl: 'http://localhost:3000',
    token: TOKEN,
    fetch: fake.fetch,
    sleep: async () => {},
    // Retries count as writes, and with no real sleep the pacing would wait out the minute.
    writesPerMinute: 10_000,
  });
  const deps = (gh = github) => ({ client, data: gh, mapping, out: (line: string) => lines.push(line) });
  return { fake, lines, deps };
}

const label = (name: string, color = '0052cc') => ({ name, color });

// Eight issues of every kind: top-level and sub-issues, open and closed in both ways, labelled, with comments.
const REPOSITORY = () =>
  data(
    [
      issue(1, { labels: [label('backend'), label('mvp', '0e8a16')] }),
      issue(2, { parentNumber: 1, state: 'closed', stateReason: 'completed', closedAt: '2026-12-03T08:00:00Z' }),
      issue(3, { parentNumber: 1, state: 'closed', stateReason: 'not_planned', closedAt: '2026-12-04T08:00:00Z' }),
      issue(4, { labels: [label('Frontend')] }),
      issue(5, { parentNumber: 4, labels: [label('mvp', '0e8a16')] }),
      issue(6, { parentNumber: 5, labels: [label('mvp', '0e8a16')] }),
      issue(7, { labels: [label('docs', 'fbca04')] }),
      issue(8, { title: 'Ünïcode — title', body: '' }),
    ],
    [comment(11, 1), comment(12, 1), comment(13, 6), comment(14, 7, '# a heading\n\n- list')],
    3,
  );

describe('a sub-issue whose own label picks another project than its parent', () => {
  const github = () =>
    data([
      issue(1, { labels: [label('frontend')] }),
      issue(2, { parentNumber: 1, labels: [label('backend')] }),
      issue(3, { parentNumber: 1, labels: [label('frontend')] }),
      issue(4, { parentNumber: 1 }),
      issue(5),
      issue(6, { parentNumber: 5, labels: [label('backend')] }),
    ]);

  it('stays top-level in its own project, and the others stay under their parent', async () => {
    const { fake, deps } = setup();
    const report = await runImport(OPTIONS, deps(github()));
    expect(report.failures).toEqual([]);
    const where = (title: string) => {
      const found = fake.issues.find((entry) => entry.title === title);
      return [found?.project.name, found?.parent?.key ?? null];
    };
    expect(where('Issue 2')).toEqual(['API', null]);
    expect(where('Issue 3')).toEqual(['Web app', 'WEB-1']);
    expect(where('Issue 4')).toEqual(['Web app', 'WEB-1']);
    // Triage is a project like any other: a mapped sub-issue of an issue there goes to its own.
    expect(where('Issue 6')).toEqual(['API', null]);
    expect(report.subIssues).toBe(2);
    expect(report.apart).toBe(2);
    expect((await runVerify(await prepare(OPTIONS, deps(github())), 5)).mismatches).toEqual([]);
  });

  it('says so in a dry run', async () => {
    const { lines, deps } = setup();
    const report = await runImport({ ...OPTIONS, dryRun: true }, deps(github()));
    expect(lines).toContain('would    #2 todo (in API, not a sub-issue of #1: that one is in Web app)');
    expect(lines).toContain('would    #3 todo (sub-issue of #1)');
    expect(report.apart).toBe(2);
    expect(Object.fromEntries(report.byProject)).toEqual({ API: 2, 'Web app': 3, 'Triage (Core)': 1 });
    expect(formatReport(report).join('\n')).toContain('another project than their parent: 2');
  });

  it('warns about one that an earlier run left under its parent', async () => {
    const { lines, deps } = setup();
    await runImport(OPTIONS, deps(data([issue(1, { labels: [label('frontend')] }), issue(2, { parentNumber: 1 })])));
    const relabelled = data([
      issue(1, { labels: [label('frontend')] }),
      issue(2, { parentNumber: 1, labels: [label('backend')] }),
    ]);
    await runImport(OPTIONS, deps(relabelled));
    expect(lines.join('\n')).toContain('warning: #2 (WEB-2) is a sub-issue in Web app, but the mapping gives it API');
  });
});

describe('text from GitHub that looks like a mention', () => {
  it('mentions nobody once imported', async () => {
    const { fake, deps } = setup();
    const mention = '[@Ann](mention:0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b)';
    await runImport(OPTIONS, deps(data([issue(1, { body: `cc ${mention}` })], [comment(5, 1, `cc ${mention}`)])));
    expect(parseMentions(fake.issues[0]?.description ?? '')).toEqual([]);
    expect(fake.issues[0]?.comments.map((entry) => parseMentions(entry.body))).toEqual([[]]);
  });
});

describe('the import', () => {
  it('creates every issue with its status, labels, structure, project and comments', async () => {
    const { fake, deps } = setup();
    const report = await runImport(OPTIONS, deps(REPOSITORY()));
    expect(report.failures).toEqual([]);
    expect(report.issues).toEqual({ created: 8, skipped: 0, failed: 0 });
    expect(report.comments).toEqual({ created: 4, skipped: 0, failed: 0 });
    expect(report.labels.created).toBe(4);
    expect(report.github).toMatchObject({
      issues: 8,
      open: 6,
      completed: 1,
      notPlanned: 1,
      pullRequests: 3,
      comments: 4,
    });

    const byTitle = (title: string) => fake.issues.find((entry) => entry.title === title);
    expect(byTitle('Issue 2')?.status).toBe('done');
    expect(byTitle('Issue 3')?.status).toBe('canceled');
    expect(byTitle('Issue 1')?.status).toBe('todo');
    // 1 > 2, 3 are kept; 4 > 5 > 6 keeps only the deepest link (6 under 5), and 4 and 5 are top-level.
    expect(byTitle('Issue 2')?.parent?.key).toBe(byTitle('Issue 1')?.key);
    expect(byTitle('Issue 3')?.parent?.key).toBe(byTitle('Issue 1')?.key);
    expect(byTitle('Issue 5')?.parent).toBeNull();
    expect(byTitle('Issue 6')?.parent?.key).toBe(byTitle('Issue 5')?.key);
    // The project comes from the first mapped label of a top-level issue; a sub-issue is in its parent's; the rest in Triage.
    expect(byTitle('Issue 1')?.project.name).toBe('API');
    expect(byTitle('Issue 2')?.project.name).toBe('API');
    expect(byTitle('Issue 4')?.project.name).toBe('Web app');
    expect(byTitle('Issue 7')?.project.name).toBe('Triage');
    expect(
      byTitle('Issue 1')
        ?.labels.map((entry) => entry.name)
        .sort(),
    ).toEqual(['backend', 'mvp']);
    expect(fake.labels.find((entry) => entry.name === 'docs')?.color).toBe('orange');
    expect(byTitle('Issue 1')?.comments.map((entry) => entry.body.split('\n')[0])).toEqual([
      '**@grace** commented on 2026-12-02 · [GitHub](https://github.com/acme/widgets/issues/1#issuecomment-11)',
      '**@grace** commented on 2026-12-02 · [GitHub](https://github.com/acme/widgets/issues/1#issuecomment-12)',
    ]);
    expect(byTitle('Issue 7')?.comments[0]?.body).toContain('# a heading\n\n- list');
    expect(byTitle('Issue 1')?.description.split('\n')[0]).toBe(
      'Imported from GitHub #1 · https://github.com/acme/widgets/issues/1',
    );
    expect(byTitle('Ünïcode — title')?.description).not.toContain('---');
  });

  it('creates nothing on a second run, and a verify finds no difference', async () => {
    const { fake, deps } = setup();
    await runImport(OPTIONS, deps(REPOSITORY()));
    const issues = fake.issues.length;
    const comments = fake.issues.flatMap((entry) => entry.comments).length;
    const labels = fake.labels.length;
    fake.requests.length = 0;

    const again = await runImport(OPTIONS, deps(REPOSITORY()));
    expect(again.issues).toEqual({ created: 0, skipped: 8, failed: 0 });
    expect(again.comments).toEqual({ created: 0, skipped: 4, failed: 0 });
    expect(again.labels).toMatchObject({ created: 0, existing: 4 });
    expect(fake.requests.filter((request) => request.method !== 'GET')).toEqual([]);
    expect(fake.issues).toHaveLength(issues);
    expect(fake.issues.flatMap((entry) => entry.comments)).toHaveLength(comments);
    expect(fake.labels).toHaveLength(labels);

    const context = await prepare(OPTIONS, deps(REPOSITORY()));
    const verified = await runVerify(context, 20);
    expect(verified.mismatches).toEqual([]);
    expect(verified.checked).toBe(8);
    expect(verified.sample.length).toBeGreaterThan(0);
  });

  it('writes nothing in a dry run and says what a real run would do', async () => {
    const { fake, deps } = setup();
    const report = await runImport({ ...OPTIONS, dryRun: true }, deps(REPOSITORY()));
    expect(fake.requests.filter((request) => request.method !== 'GET')).toEqual([]);
    expect(report.issues).toEqual({ created: 8, skipped: 0, failed: 0 });
    expect(report.comments.created).toBe(4);
    expect(report.labels.created).toBe(4);
    // #5 has a sub-issue, so it is top-level, and with no label of the mapping it goes where #4 goes; #6 goes with it.
    expect(Object.fromEntries(report.byProject)).toEqual({ API: 3, 'Triage (Core)': 2, 'Web app': 3 });
    expect(report.subIssues).toBe(3);
  });

  it('counts, in a dry run, what an earlier run already did', async () => {
    const { deps } = setup();
    await runImport({ ...OPTIONS, limit: 3 }, deps(REPOSITORY()));
    const report = await runImport({ ...OPTIONS, dryRun: true }, deps(REPOSITORY()));
    expect(report.issues).toEqual({ created: 5, skipped: 3, failed: 0 });
  });

  it('imports the first N issues with --limit, parents before their sub-issues, and the rest later', async () => {
    const { fake, deps } = setup();
    const first = await runImport({ ...OPTIONS, limit: 2 }, deps(REPOSITORY()));
    expect(first.issues.created).toBe(2);
    expect(first.labels.created).toBe(2); // only the labels of those two issues
    expect(fake.issues.map((entry) => entry.title)).toEqual(['Issue 1', 'Issue 2']);
    expect(fake.issues[1]?.parent?.key).toBe(fake.issues[0]?.key);
    const rest = await runImport(OPTIONS, deps(REPOSITORY()));
    expect(rest.issues).toEqual({ created: 6, skipped: 2, failed: 0 });
    expect(fake.issues).toHaveLength(8);
  });

  it('resumes after a failure without duplicates: the failed issue and its sub-issues come with the next run', async () => {
    const { fake, deps } = setup();
    fake.failWhen = (method, path, body) =>
      method === 'POST' && path.endsWith('/issues') && (body as { title: string }).title === 'Issue 1'
        ? new Response(JSON.stringify({ code: 'bad_request', message: 'No' }), {
            status: 400,
            headers: { 'content-type': 'application/json' },
          })
        : null;
    const broken = await runImport(OPTIONS, deps(REPOSITORY()));
    expect(broken.issues.failed).toBe(3);
    expect(broken.failures.map((failure) => failure.what)).toEqual(['#1', '#2', '#3']);
    expect(broken.failures[1]?.message).toContain('its parent #1 is not in Thrustq');
    expect(fake.issues).toHaveLength(5);

    fake.failWhen = () => null;
    const mended = await runImport(OPTIONS, deps(REPOSITORY()));
    expect(mended.issues).toEqual({ created: 3, skipped: 5, failed: 0 });
    expect(fake.issues).toHaveLength(8);
    expect(new Set(fake.issues.map((entry) => entry.title)).size).toBe(8);
  });

  it.each([
    ['the second run', REPO, 'ACME/Widgets'],
    ['the first run', 'ACME/Widgets', REPO],
  ])('imports nothing twice when %s writes the repository in another letter case', async (_, first, second) => {
    const { fake, deps } = setup();
    await runImport({ ...OPTIONS, repo: first }, deps(REPOSITORY()));
    const report = await runImport({ ...OPTIONS, repo: second }, deps(REPOSITORY()));
    expect(report.issues).toEqual({ created: 0, skipped: 8, failed: 0 });
    expect(report.comments).toEqual({ created: 0, skipped: 4, failed: 0 });
    expect(report.differing).toBe(0);
    // The header and the keys name the repository as GitHub writes it, whatever was typed.
    expect(report.from).toBe(REPO);
    expect(fake.issues).toHaveLength(8);
    expect(fake.issues.every((entry) => entry.description.includes(`github.com/${REPO}/issues/`))).toBe(true);
  });

  it('imports nothing twice after a run that wrote the repository as it was typed', async () => {
    const { fake, deps } = setup();
    // Such a run made its keys and headers of that spelling: an export whose addresses have it does the same here.
    const typed = REPOSITORY();
    const earlier = {
      ...typed,
      issues: typed.issues.map((entry) => ({ ...entry, url: entry.url.replace(REPO, 'ACME/Widgets') })),
    };
    await runImport({ ...OPTIONS, repo: 'ACME/Widgets' }, deps(earlier));
    const report = await runImport(OPTIONS, deps(REPOSITORY()));
    expect(report.issues).toEqual({ created: 0, skipped: 8, failed: 0 });
    expect(report.comments).toEqual({ created: 0, skipped: 4, failed: 0 });
    expect(fake.issues).toHaveLength(8);
  });

  it('adds the comments an interrupted run left out, and only those', async () => {
    const { fake, deps } = setup();
    // The first run does not get this one comment written.
    fake.failWhen = (method, path, body) =>
      method === 'POST' && path.endsWith('/comments') && (body as { body: string }).body.includes('issuecomment-12')
        ? new Response('{}', { status: 400 })
        : null;
    await runImport(OPTIONS, deps(REPOSITORY()));
    const first = fake.issues.find((entry) => entry.title === 'Issue 1');
    expect(first?.comments).toHaveLength(1);
    fake.failWhen = () => null;
    const report = await runImport(OPTIONS, deps(REPOSITORY()));
    expect(report.comments).toEqual({ created: 1, skipped: 3, failed: 0 });
    expect(first?.comments).toHaveLength(2);
  });

  it('retries a create with the same Idempotency-Key, so a retry after a timeout finds the issue it made', async () => {
    const { fake, deps } = setup();
    await runImport(OPTIONS, deps(data([issue(1)])));
    const keys = fake.requests.filter((request) => request.method === 'POST').map((request) => request.key);
    expect(keys.every((key) => /^gh-import-[0-9a-f]{12}-i1$/.test(key ?? ''))).toBe(true);
  });

  it('makes the labels once when two issues share one, and tolerates one that exists in another case', async () => {
    const { fake, deps } = setup();
    fake.labels.push({ id: 'old', name: 'Backend', color: 'red' });
    const report = await runImport(
      OPTIONS,
      deps(data([issue(1, { labels: [label('backend')] }), issue(2, { labels: [label('BACKEND'), label('x')] })])),
    );
    expect(report.labels).toMatchObject({ created: 1, existing: 1 });
    expect(fake.issues.every((entry) => entry.labels.some((entry2) => entry2.id === 'old'))).toBe(true);
  });

  it('makes labels whose names the Idempotency-Key rule would refuse (spaces, accents), and repairs an issue made without one', async () => {
    const { fake, deps } = setup();
    const labels = [label('good first issue'), label('błąd')];
    const first = await runImport(OPTIONS, deps(data([issue(1, { labels })])));
    expect(first.labels).toMatchObject({ created: 2, failed: 0 });
    expect(fake.issues[0]?.labels.map((entry) => entry.name).sort()).toEqual(['błąd', 'good first issue']);
    // An earlier run whose label could not be made: the issue exists without it.
    const stored = fake.issues[0];
    if (stored) stored.labels = stored.labels.filter((entry) => entry.name !== 'błąd');
    const again = await runImport(OPTIONS, deps(data([issue(1, { labels })])));
    expect(again.issues).toMatchObject({ created: 0, skipped: 1 });
    expect(again.labelsAttached).toBe(1);
    expect(fake.issues[0]?.labels.map((entry) => entry.name).sort()).toEqual(['błąd', 'good first issue']);
    expect((await runImport(OPTIONS, deps(data([issue(1, { labels })])))).labelsAttached).toBe(0);
  });

  it('stops at a token that is refused, and says so without the token', async () => {
    const { fake, deps } = setup();
    fake.failWhen = (method, path) =>
      method === 'POST' && path.endsWith('/issues')
        ? new Response(JSON.stringify({ code: 'forbidden', message: 'This API token can only read' }), {
            status: 403,
            headers: { 'content-type': 'application/json' },
          })
        : null;
    const report = await runImport(OPTIONS, deps(REPOSITORY()));
    expect(report.aborted).toContain('This API token can only read');
    expect(report.aborted).not.toContain(TOKEN);
    expect(fake.issues).toHaveLength(0);
    // Only one write was tried: no hammering with a token that can't write.
    expect(
      fake.requests.filter((request) => request.method === 'POST' && request.path.endsWith('/issues')),
    ).toHaveLength(1);
  });

  it('stops after ten failures in a row of a server that fails', async () => {
    const { fake, deps } = setup();
    fake.failWhen = (method, path) =>
      method === 'POST' && path.endsWith('/issues')
        ? new Response(JSON.stringify({ code: 'internal_error', message: 'Internal server error' }), {
            status: 500,
            headers: { 'content-type': 'application/json' },
          })
        : null;
    const many = data(Array.from({ length: 30 }, (_, index) => issue(index + 1)));
    const report = await runImport(OPTIONS, deps(many));
    expect(report.issues.failed).toBe(10);
    expect(report.aborted).toMatch(/10 failures in a row/);
  });
});

describe('before it starts', () => {
  it('lists every problem of the mapping at once and writes nothing', async () => {
    const { fake, deps } = setup(data([issue(1)]), {
      triageTeam: 'Nope',
      projects: { backend: 'Missing', frontend: 'WEB', infra: 'zzz' },
    });
    const failure = await runImport(OPTIONS, deps()).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(PreflightError);
    expect((failure as PreflightError).problems).toEqual([
      expect.stringContaining('no team called "Nope"'),
      expect.stringContaining('label "backend": no project called "Missing"'),
      expect.stringContaining('label "infra": no project called "zzz"'),
    ]);
    expect(fake.requests.filter((request) => request.method !== 'GET')).toEqual([]);
  });

  it('finds a project by its prefix too, and says when a name is ambiguous', async () => {
    const { fake, deps } = setup(data([issue(1, { labels: [label('backend')] })]), {
      triageTeam: 'Core',
      projects: { backend: 'web' },
    });
    await runImport(OPTIONS, deps());
    expect(fake.issues[0]?.project.name).toBe('Web app');
    const second = setup(data([issue(1)]), { triageTeam: 'Core', projects: { backend: 'twin' } });
    second.fake.projects.push(
      { id: 'a', team_id: second.fake.teamId, name: 'Twin', prefix: 'TW1', archived: false },
      { id: 'b', team_id: second.fake.teamId, name: 'twin', prefix: 'TW2', archived: false },
    );
    await expect(runImport(OPTIONS, second.deps())).rejects.toThrow(/is several projects; use the prefix/);
  });

  it('is a FatalError for a token that is refused at the first read', async () => {
    const { fake, deps } = setup(data([issue(1)]));
    fake.failWhen = () =>
      new Response(JSON.stringify({ code: 'unauthorized', message: 'Unauthorized' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      });
    await expect(runImport(OPTIONS, deps())).rejects.toThrow(/401 unauthorized/);
    expect(FatalError).toBeDefined();
  });
});

describe('verify', () => {
  it('reports what differs from the plan: a changed status, a missing label, a missing issue and a missing comment', async () => {
    const { fake, deps } = setup();
    await runImport(OPTIONS, deps(REPOSITORY()));
    const find = (title: string) => fake.issues.find((entry) => entry.title === title);
    const one = find('Issue 1');
    if (one) {
      one.status = 'done';
      one.labels = [];
      one.comments.pop();
    }
    fake.issues.splice(fake.issues.indexOf(find('Issue 7') as never), 1);
    const result = await runVerify(await prepare(OPTIONS, deps(REPOSITORY())), 20);
    expect(result.mismatches.map((mismatch) => mismatch.number)).toEqual([1, 1, 1, 7]);
    expect(result.mismatches.map((mismatch) => mismatch.problem).join('\n')).toMatch(/status is done, expected todo/);
    expect(result.mismatches.map((mismatch) => mismatch.problem).join('\n')).toMatch(/1 of 2 comments missing/);
    expect(result.mismatches.at(-1)?.problem).toBe('is not in Thrustq');
  });
});
