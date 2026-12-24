import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  formatReport,
  type ImportOptions,
  prepare,
  runImport,
  runVerify,
  ThrustqClient,
} from '../../import-core/src/index.ts';
import type { JiraScope } from './jira.ts';
import { jiraSource } from './source.ts';
import {
  FAKE_JIRA_EMAIL,
  FAKE_JIRA_TOKEN,
  FakeThrustq,
  MAPPING,
  readFixtures,
  startFakeJira,
  TOKEN,
} from './test-support.ts';

// The whole import: the recorded fixtures behind the fake Jira server, written into the in-memory Thrustq of the core.

let jira: Awaited<ReturnType<typeof startFakeJira>>;
beforeAll(async () => {
  jira = await startFakeJira();
});
afterAll(() => jira.close());

const OPTIONS: ImportOptions = { dryRun: false, limit: null, workspaceId: null };
const credentials = { email: FAKE_JIRA_EMAIL, apiToken: FAKE_JIRA_TOKEN };

async function setup(scope?: JiraScope) {
  const fake = new FakeThrustq();
  const client = new ThrustqClient({
    baseUrl: 'http://127.0.0.1:3000',
    token: TOKEN,
    fetch: fake.fetch,
    sleep: async () => {},
  });
  const lines: string[] = [];
  const deps = { client, mapping: MAPPING, out: (line: string) => lines.push(line) };
  const { source, notes } = jiraSource(await readFixtures(jira.url, credentials, scope), MAPPING);
  return { fake, deps, lines, source, notes };
}

describe('the import of the fixtures', () => {
  it('makes each link of Jira that Thrustq has once, and a second run adds none', async () => {
    const { fake, deps, lines, source } = await setup();
    const report = await runImport(source, OPTIONS, deps);
    // Six link entries in the fixtures, two for each link.
    expect(report.relations).toEqual({ created: 3, skipped: 0, failed: 0, missing: 0 });
    expect(lines.filter((line) => / (blocks|is related to|is a duplicate of) /.test(line))).toEqual([
      'created  PLAT-2 blocks PLAT-4',
      'created  PLAT-6 is a duplicate of PLAT-4',
      'created  MOB-1 is related to PLAT-4',
    ]);
    fake.requests.length = 0;
    const again = await runImport(source, OPTIONS, deps);
    expect(again.relations).toEqual({ created: 0, skipped: 3, failed: 0, missing: 0 });
    expect(fake.requests.filter((request) => request.method !== 'GET')).toEqual([]);
    expect((await runVerify(await prepare(source, OPTIONS, deps), 20)).mismatches).toEqual([]);
  });

  it('gives the core the status names that decide a category, and the story points', async () => {
    const { source } = await setup();
    const of = (status: string) => source.issues.filter((issue) => issue.status === status);
    expect(of('in_progress')[0]).toMatchObject({ statusName: 'In Review', estimate: 5 });
    // A resolution made these Canceled, and "No Category" was guessed: neither name decides a category.
    expect([...of('canceled'), ...of('backlog').filter((issue) => issue.statusName !== undefined)]).toEqual([
      expect.not.objectContaining({ statusName: expect.anything() }),
      expect.not.objectContaining({ statusName: expect.anything() }),
    ]);
  });

  it('makes every issue with its status, priority, labels, parent, project, comments and header', async () => {
    const { fake, deps, source } = await setup();
    const report = await runImport(source, OPTIONS, deps);
    expect(report.failures).toEqual([]);
    expect(report.issues).toEqual({ created: 13, skipped: 0, failed: 0 });
    expect(report.comments).toEqual({ created: 14, skipped: 0, failed: 0 });
    expect(report.labels).toMatchObject({ created: 5, existing: 0 });
    expect(report.subIssues).toBe(2);
    expect(report.droppedLinks).toEqual([]);

    const byTitle = (title: string) => fake.issues.find((entry) => entry.title === title);
    expect(fake.issues.map((entry) => [entry.title, entry.status, entry.priority])).toEqual([
      ['Set up the build pipeline', 'done', 'high'],
      ['Cache the install step', 'in_review', 'medium'],
      ['Key the cache by lockfile hash', 'todo', 'low'],
      ['Login page is slow', 'backlog', 'urgent'],
      ['Remove the old Jenkins job', 'canceled', 'low'],
      ['Login is slow on mobile', 'canceled', 'medium'],
      ['Upgrade the base image', 'backlog', 'none'],
      ['Czy migracje działają? Ünïcode — title', 'todo', 'none'],
      ['App crashes on launch', 'in_progress', 'low'],
      ['Add a crash report', 'done', 'medium'],
      ['Stability', 'todo', 'none'],
      ['Splash screen flickers', 'done', 'high'],
      ['Rotate the signing keys', 'todo', 'high'],
    ]);
    // A sub-task is in its parent's project; a top-level issue in the project of its Jira project, else in Triage.
    expect(byTitle('Cache the install step')?.project.name).toBe('API');
    expect(byTitle('Key the cache by lockfile hash')?.parent?.key).toBe(byTitle('Cache the install step')?.key);
    expect(byTitle('Key the cache by lockfile hash')?.project.name).toBe('API');
    expect(byTitle('App crashes on launch')?.project.name).toBe('Web app');
    expect(byTitle('Add a crash report')?.parent?.key).toBe(byTitle('App crashes on launch')?.key);
    expect(byTitle('Rotate the signing keys')?.project.name).toBe('Triage');
    // The epic of a story is not a parent: both are top-level, and the story names it.
    expect(byTitle('Cache the install step')?.parent).toBeNull();
    expect(byTitle('Cache the install step')?.description).toContain('- Epic: PLAT-1');
    expect(
      byTitle('Cache the install step')
        ?.labels.map((entry) => entry.name)
        .sort(),
    ).toEqual(['ci', 'performance']);
    expect(byTitle('Set up the build pipeline')?.comments.map((entry) => entry.body.split('\n')[0])).toEqual([
      '**Grace Hopper** commented on 2026-11-02 · [Jira](https://acme.atlassian.net/browse/PLAT-1?focusedCommentId=10100)',
      '**Release bot** commented on 2026-11-20 · [Jira](https://acme.atlassian.net/browse/PLAT-1?focusedCommentId=10101)',
    ]);
    // The comments that did not come with the search are there, in order.
    expect(byTitle('Login page is slow')?.comments.map((entry) => entry.body.split('\n\n')[1])).toEqual([
      'Reproduced on the staging site.',
      'The avatar request takes 2 seconds.',
      'Is it the image size?',
      'Yes, the original is 4 MB.',
      'Then resize on upload.',
    ]);
    // ADF became Markdown: a mention is text, a code mark is code, a link is a link.
    expect(byTitle('Cache the install step')?.comments[0]?.body).toContain('@Grace Hopper can you review the key?');
    expect(byTitle('Set up the build pipeline')?.description).toContain(
      '## Goal\n\nRun build, lint and tests on every push.\n\n- Cache the install step\n- Fail the build on a type error\n\nNotes live in [the wiki](https://example.com/wiki/pipeline).',
    );
    expect(byTitle('Cache the install step')?.description).toContain('Restore `node_modules` from the cache');

    const description = byTitle('Cache the install step')?.description ?? '';
    expect(description.split('\n')[0]).toBe('Imported from Jira PLAT-2 · https://acme.atlassian.net/browse/PLAT-2');
    expect(description).toContain('- Assignee: Grace Hopper');
    expect(description).toContain('- Story points: 5');
    expect(description).toContain('- Sprints: Sprint 3 (closed), Sprint 4 (active)');
    expect(description).toContain('- Due 2026-12-20');
    expect(description).toContain('- Blocks: PLAT-4');
    expect(byTitle('Login page is slow')?.description).toContain('- Is blocked by: PLAT-2');
    expect(byTitle('Login page is slow')?.description).toContain('- Is duplicated by: PLAT-6');
    expect(byTitle('Login page is slow')?.description).toContain('- Relates to: MOB-1');
    expect(byTitle('Upgrade the base image')?.description).toContain('- Jira priority: Blocker');
    expect(byTitle('Upgrade the base image')?.description).toContain('- Epic: PLAT-1');
    expect(byTitle('Czy migracje działają? Ünïcode — title')?.description).toContain('- Epic: OPS-9');
    expect(byTitle('Splash screen flickers')?.description).toContain('- Jira resolution: Cannot Reproduce');
    expect(byTitle('Remove the old Jenkins job')?.description).toContain("- Jira resolution: Won't Do");
  });

  it('creates nothing on a second run, and a verify finds no difference', async () => {
    const { fake, deps, source } = await setup();
    await runImport(source, OPTIONS, deps);
    const issues = fake.issues.length;
    const comments = fake.issues.flatMap((entry) => entry.comments).length;
    const labels = fake.labels.length;
    fake.requests.length = 0;

    // Read again from Jira, as a second run of the command does.
    const again = await runImport(jiraSource(await readFixtures(jira.url, credentials), MAPPING).source, OPTIONS, deps);
    expect(again.issues).toEqual({ created: 0, skipped: 13, failed: 0 });
    expect(again.comments).toEqual({ created: 0, skipped: 14, failed: 0 });
    expect(again.labels).toMatchObject({ created: 0 });
    expect(fake.requests.filter((request) => request.method !== 'GET')).toEqual([]);
    expect(fake.issues).toHaveLength(issues);
    expect(fake.issues.flatMap((entry) => entry.comments)).toHaveLength(comments);
    expect(fake.labels).toHaveLength(labels);

    const verified = await runVerify(await prepare(source, OPTIONS, deps), 20);
    expect(verified.mismatches).toEqual([]);
    expect(verified.checked).toBe(13);
    expect(verified.sample.join('\n')).toContain('PLAT-3 →');
    expect(verified.sample.join('\n')).toContain('Jira parent PLAT-2');
  });

  it('finds what is different in a verify: an issue changed in Thrustq since the run', async () => {
    const { fake, deps, source } = await setup();
    await runImport(source, OPTIONS, deps);
    const changed = fake.issues.find((entry) => entry.title === 'Login page is slow');
    if (changed) changed.status = 'done';
    const verified = await runVerify(await prepare(source, OPTIONS, deps), 20);
    expect(verified.mismatches.map((mismatch) => `${mismatch.issue} ${mismatch.problem}`)).toEqual([
      expect.stringMatching(/^PLAT-4 status is done, expected todo/),
    ]);
  });

  it('finishes a run that stopped half way, with no duplicate', async () => {
    const { fake, deps, source } = await setup();
    await runImport(source, { ...OPTIONS, limit: 4 }, deps);
    expect(fake.issues).toHaveLength(4);
    const rest = await runImport(source, OPTIONS, deps);
    expect(rest.issues).toEqual({ created: 9, skipped: 4, failed: 0 });
    expect(fake.issues).toHaveLength(13);
    expect(new Set(fake.issues.map((entry) => entry.title)).size).toBe(13);
  });

  it('does not duplicate an issue whose title changed in Jira since the first run', async () => {
    const { fake, deps, source } = await setup();
    await runImport(source, OPTIONS, deps);
    const data = await readFixtures(jira.url, credentials);
    const renamed = {
      ...data,
      issues: data.issues.map((issue) => (issue.key === 'PLAT-1' ? { ...issue, summary: 'Renamed' } : issue)),
    };
    const again = await runImport(jiraSource(renamed, MAPPING).source, OPTIONS, deps);
    expect(again.issues.created).toBe(0);
    expect(fake.issues).toHaveLength(13);
  });

  it('keeps one scope per site: the issues of another Jira site are not taken for these', async () => {
    const { fake, deps, source } = await setup();
    await runImport(source, OPTIONS, deps);
    const data = await readFixtures(jira.url, credentials);
    const other = jiraSource(
      {
        ...data,
        site: { baseUrl: 'https://other.atlassian.net', host: 'other.atlassian.net', name: 'Other' },
        issues: data.issues.map((issue) => ({ ...issue, url: issue.url.replace('acme', 'other') })),
      },
      MAPPING,
    ).source;
    const report = await runImport(other, { ...OPTIONS, dryRun: true }, deps);
    expect(report.issues).toMatchObject({ created: 13, skipped: 0 });
    expect(fake.issues).toHaveLength(13);
  });

  it('imports one project on its own', async () => {
    const { fake, deps, source } = await setup({ projects: ['MOB'], jql: null });
    const report = await runImport(source, OPTIONS, deps);
    expect(report.issues.created).toBe(4);
    expect(fake.issues.map((entry) => entry.title)).toEqual([
      'App crashes on launch',
      'Add a crash report',
      'Stability',
      'Splash screen flickers',
    ]);
  });

  it('writes nothing in a dry run and says what it would do', async () => {
    const { fake, deps, lines, source } = await setup();
    const report = await runImport(source, { ...OPTIONS, dryRun: true }, deps);
    expect(report.issues.created).toBe(13);
    expect(fake.requests.filter((request) => request.method !== 'GET')).toEqual([]);
    expect(lines).toContain('would    PLAT-3 todo (sub-issue of PLAT-2)');
    expect(formatReport(report).join('\n')).toContain(
      'Jira: 13 issues in 3 projects (8 open, 3 done, 2 canceled), 14 comments',
    );
  });

  it('lists a parent before its sub-issues, so --limit never cuts a sub-issue from its parent', async () => {
    const { source } = await setup();
    const position = new Map(source.issues.map((issue, index) => [issue.ref, index]));
    for (const issue of source.issues) {
      if (issue.parentRef !== null) expect(position.get(issue.parentRef)).toBeLessThan(position.get(issue.ref) ?? 0);
    }
  });

  it('says what it could not map', async () => {
    const { notes } = await setup();
    expect(notes).toEqual([
      '  Issues with an assignee: 4. Named in the header, nobody is assigned (the people of Jira are not users of Thrustq)',
      '  Issues in a sprint: 2. In the header, the sprints of Jira are not recreated',
      '  Issues with a due date: 1. In the header, Thrustq has no due dates',
      '  Issues under an epic (or another parent above a story): 4. The epic is in the header, Thrustq nests only sub-tasks',
      '  Issues in a status with no category (or one this script does not know): 1. Imported as Backlog',
      '  Resolved issues whose resolution is not Done (Cannot Reproduce 1): 1. Imported as Done; only "Won\'t Do" and "Duplicate" are Canceled; the resolution is in the header',
      '  Issues with a priority this script does not map (Blocker 1): 1. Imported with no priority; the Jira priority is in the header',
      '  Attachments: 2. Not imported: the files stay in Jira, and a description that showed one says "Attachment not imported"',
      '  Descriptions and comments with a loss (macro "jira-chart" read as text): 1. The text is kept, see the guide',
      '  Descriptions and comments with a loss (attachment not imported): 1. The text is kept, see the guide',
      '  Descriptions and comments with a loss (panel shown as a quote): 1. The text is kept, see the guide',
    ]);
  });
});

describe('what changes in Jira between runs', () => {
  it('knows its comments after the authors were renamed, in a run and in a verify', async () => {
    const { deps, source } = await setup();
    await runImport(source, OPTIONS, deps);
    const data = await readFixtures(jira.url, credentials);
    const renamed = {
      ...data,
      issues: data.issues.map((issue) => ({
        ...issue,
        comments: issue.comments.map((comment) => ({ ...comment, author: `${comment.author} (renamed)` })),
      })),
    };
    const after = jiraSource(renamed, MAPPING).source;
    const again = await runImport(after, OPTIONS, deps);
    expect(again.comments).toEqual({ created: 0, skipped: 14, failed: 0 });
    const verified = await runVerify(await prepare(after, OPTIONS, deps), 5);
    expect(verified.mismatches.filter((entry) => entry.problem.includes('comments'))).toEqual([]);
  });

  it('does not take one comment for another', async () => {
    const { fake, deps, source } = await setup();
    await runImport(source, OPTIONS, deps);
    for (const entry of fake.issues)
      for (const comment of entry.comments) comment.body = comment.body.replace(/focusedCommentId=\d+/, '$&9');
    const verified = await runVerify(await prepare(source, OPTIONS, deps), 5);
    expect(verified.mismatches.map((entry) => entry.problem)).toEqual(
      expect.arrayContaining([expect.stringContaining('comments missing')]),
    );
  });
});

describe('a site whose sub-tasks have sub-tasks', () => {
  it('keeps one top-level when its only sub-task cannot be read', async () => {
    const data = await readFixtures(jira.url, credentials);
    // PLAT-3 is a sub-task of PLAT-2; give it one of its own, which is the one that fails.
    const unreadable = [{ ref: 'PLAT-99', message: 'no', parentRef: 'PLAT-3' }];
    const { source } = jiraSource({ ...data, unreadable }, MAPPING);
    expect(source.issues.find((issue) => issue.ref === 'PLAT-3')?.parentRef).toBeNull();
    expect(source.droppedLinks).toContain('PLAT-3');
    expect(source.droppedLinks).not.toContain('PLAT-99');
  });
});
