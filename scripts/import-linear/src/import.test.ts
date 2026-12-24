import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  formatReport,
  type ImportOptions,
  prepare,
  runImport,
  runVerify,
  ThrustqClient,
} from '../../import-core/src/index.ts';
import { linearSource } from './source.ts';
import { FAKE_LINEAR_KEY, FakeThrustq, MAPPING, readFixtures, startFakeLinear, TOKEN } from './test-support.ts';

// The whole import: the recorded fixtures behind the fake Linear server, written into the in-memory Thrustq of the core.

let linear: Awaited<ReturnType<typeof startFakeLinear>>;
beforeAll(async () => {
  linear = await startFakeLinear();
});
afterAll(() => linear.close());

const OPTIONS: ImportOptions = { dryRun: false, limit: null, workspaceId: null };

async function setup(teams: readonly string[] | null = null) {
  const fake = new FakeThrustq();
  const client = new ThrustqClient({
    baseUrl: 'http://127.0.0.1:3000',
    token: TOKEN,
    fetch: fake.fetch,
    sleep: async () => {},
  });
  const lines: string[] = [];
  const deps = { client, mapping: MAPPING, out: (line: string) => lines.push(line) };
  const { source, notes } = linearSource(await readFixtures(linear.url, FAKE_LINEAR_KEY, teams), MAPPING);
  return { fake, deps, lines, source, notes };
}

describe('the import of the fixtures', () => {
  it('makes every issue with its state, priority, labels, parent, project, comments and header', async () => {
    const { fake, deps, source } = await setup();
    const report = await runImport(source, OPTIONS, deps);
    expect(report.failures).toEqual([]);
    expect(report.issues).toEqual({ created: 9, skipped: 0, failed: 0 });
    expect(report.comments).toEqual({ created: 7, skipped: 0, failed: 0 });
    expect(report.labels).toMatchObject({ created: 3, existing: 0 });
    expect(report.subIssues).toBe(3);
    expect(report.droppedLinks).toEqual(['ENG-5']);

    const byTitle = (title: string) => fake.issues.find((entry) => entry.title === title);
    expect(fake.issues.map((entry) => [entry.title, entry.status, entry.priority])).toEqual([
      ['Set up the build pipeline', 'done', 'high'],
      ['Cache the install step', 'in_review', 'medium'],
      ['Cache installs per branch', 'canceled', 'none'],
      ['Login page is slow', 'backlog', 'urgent'],
      ['Speed up the avatar request', 'todo', 'high'],
      ['Resize avatars on upload', 'backlog', 'low'],
      ['Czy migracje działają? Ünïcode — title', 'backlog', 'none'],
      ['App crashes on launch', 'in_progress', 'low'],
      ['Old splash screen', 'done', 'medium'],
    ]);
    // A sub-issue is in its parent's project; a top-level one in the project of its Linear project, else of its team, else in Triage.
    expect(byTitle('Set up the build pipeline')?.project.name).toBe('API');
    expect(byTitle('Cache the install step')?.parent?.key).toBe(byTitle('Set up the build pipeline')?.key);
    expect(byTitle('Cache the install step')?.project.name).toBe('API');
    expect(byTitle('Login page is slow')?.project.name).toBe('Triage');
    expect(byTitle('App crashes on launch')?.project.name).toBe('Web app');
    expect(byTitle('Old splash screen')?.project.name).toBe('API');
    // ENG-5 has a sub-issue (ENG-6), so it is top-level whatever Linear says.
    expect(byTitle('Speed up the avatar request')?.parent).toBeNull();
    expect(byTitle('Resize avatars on upload')?.parent?.key).toBe(byTitle('Speed up the avatar request')?.key);
    expect(
      byTitle('Cache the install step')
        ?.labels.map((entry) => entry.name)
        .sort(),
    ).toEqual(['Bug', 'Infra']);
    // The first issue that has a label sets its colour: Bug is red on ENG-2 and orange on MOB-1.
    expect(fake.labels.find((entry) => entry.name === 'Bug')?.color).toBe('red');
    expect(byTitle('Set up the build pipeline')?.comments.map((entry) => entry.body.split('\n')[0])).toEqual([
      expect.stringMatching(
        /^\*\*Ada Lovelace\*\* commented on 2026-12-02 · \[Linear\]\(https:\/\/linear\.app\/acme\/issue\/ENG-1#comment-/,
      ),
      expect.stringMatching(/^\*\*Grace Hopper\*\* commented on 2026-12-03 /),
      expect.stringMatching(/^\*\*Release bot\*\* commented on 2026-12-03 /),
    ]);
    expect(byTitle('Login page is slow')?.comments).toHaveLength(3);
    const description = byTitle('Set up the build pipeline')?.description ?? '';
    expect(description.split('\n')[0]).toBe('Imported from Linear ENG-1 · https://linear.app/acme/issue/ENG-1/eng-1');
    expect(description).toContain('- Assignee: Ada Lovelace');
    expect(description).toContain('- Estimate: 5');
    expect(description).toContain('- Cycle: Cycle 3 (2026-11-30 to 2026-12-14)');
    expect(description).toContain('- Blocks: ENG-4');
    expect(byTitle('Login page is slow')?.description).toContain('- Blocked by: ENG-1');
    expect(byTitle('Czy migracje działają? Ünïcode — title')?.description).toContain('- Linear parents: OPS-9');
    expect(byTitle('Old splash screen')?.description).toContain('- Archived in Linear 2026-12-10');
  });

  it('makes each relation of Linear once, after both issues exist', async () => {
    const { fake, deps, lines, source } = await setup();
    const report = await runImport(source, OPTIONS, deps);
    // Six entries in the fixtures, two for each relation.
    expect(report.relations).toEqual({ created: 3, skipped: 0, failed: 0, missing: 0 });
    expect(lines.filter((line) => / (blocks|is related to|is a duplicate of) /.test(line))).toEqual([
      'created  ENG-1 blocks ENG-4',
      'created  ENG-3 is a duplicate of ENG-2',
      'created  ENG-5 is related to MOB-1',
    ]);
    expect(fake.relations.map((entry) => entry.type)).toEqual(['blocks', 'duplicate_of', 'related']);
    const login = fake.issues.find((entry) => entry.title === 'Login page is slow');
    const pipeline = fake.issues.find((entry) => entry.title === 'Set up the build pipeline');
    expect(login && fake.relationsOf(login)).toMatchObject([{ type: 'blocked_by', issue: { key: pipeline?.key } }]);
  });

  it('makes a relation to another team once that team is imported too', async () => {
    const { fake, deps, source } = await setup(['ENG']);
    const first = await runImport(source, OPTIONS, deps);
    expect(first.relations).toEqual({ created: 2, skipped: 0, failed: 0, missing: 1 });
    const { source: mobile } = linearSource(await readFixtures(linear.url, FAKE_LINEAR_KEY, ['MOB']), MAPPING);
    const second = await runImport(mobile, OPTIONS, deps);
    expect(second.relations).toEqual({ created: 1, skipped: 0, failed: 0, missing: 0 });
    expect(fake.relations).toHaveLength(3);
  });

  it('creates nothing on a second run, and a verify finds no difference', async () => {
    const { fake, deps, source } = await setup();
    await runImport(source, OPTIONS, deps);
    const issues = fake.issues.length;
    const comments = fake.issues.flatMap((entry) => entry.comments).length;
    const labels = fake.labels.length;
    fake.requests.length = 0;

    // Read again from Linear, as a second run of the command does.
    const again = await runImport(
      linearSource(await readFixtures(linear.url, FAKE_LINEAR_KEY), MAPPING).source,
      OPTIONS,
      deps,
    );
    expect(again.issues).toEqual({ created: 0, skipped: 9, failed: 0 });
    expect(again.comments).toEqual({ created: 0, skipped: 7, failed: 0 });
    expect(again.labels).toMatchObject({ created: 0, existing: 3 });
    expect(again.relations).toEqual({ created: 0, skipped: 3, failed: 0, missing: 0 });
    expect(fake.requests.filter((request) => request.method !== 'GET')).toEqual([]);
    expect(fake.issues).toHaveLength(issues);
    expect(fake.issues.flatMap((entry) => entry.comments)).toHaveLength(comments);
    expect(fake.labels).toHaveLength(labels);

    const verified = await runVerify(await prepare(source, OPTIONS, deps), 20);
    expect(verified.mismatches).toEqual([]);
    expect(verified.checked).toBe(9);
    expect(verified.sample.length).toBeGreaterThan(0);
    expect(verified.sample.join('\n')).toContain('ENG-2 →');
    expect(verified.sample.join('\n')).toContain('Linear parent ENG-1');
  });

  it('finishes a run that stopped half way, with no duplicate', async () => {
    const { fake, deps, source } = await setup();
    await runImport(source, { ...OPTIONS, limit: 4 }, deps);
    expect(fake.issues).toHaveLength(4);
    const rest = await runImport(source, OPTIONS, deps);
    expect(rest.issues).toEqual({ created: 5, skipped: 4, failed: 0 });
    expect(fake.issues).toHaveLength(9);
    expect(new Set(fake.issues.map((entry) => entry.title)).size).toBe(9);
  });

  it('does not duplicate an issue whose title changed in Linear since the first run', async () => {
    const { fake, deps, source } = await setup();
    await runImport(source, OPTIONS, deps);
    const data = await readFixtures(linear.url, FAKE_LINEAR_KEY);
    const renamed = {
      ...data,
      issues: data.issues.map((issue) =>
        issue.identifier === 'ENG-1'
          ? { ...issue, title: 'Renamed', url: issue.url.replace('/eng-1', '/renamed') }
          : issue,
      ),
    };
    const again = await runImport(linearSource(renamed, MAPPING).source, OPTIONS, deps);
    expect(again.issues.created).toBe(0);
    expect(fake.issues).toHaveLength(9);
  });

  it('keeps one scope per workspace: the issues of another Linear workspace are not taken for these', async () => {
    const { fake, deps, source } = await setup();
    await runImport(source, OPTIONS, deps);
    const data = await readFixtures(linear.url, FAKE_LINEAR_KEY);
    const other = linearSource({ ...data, organization: { name: 'Other', urlKey: 'other' } }, MAPPING).source;
    const report = await runImport(other, { ...OPTIONS, dryRun: true }, deps);
    expect(report.issues).toMatchObject({ created: 9, skipped: 0 });
    expect(fake.issues).toHaveLength(9);
  });

  it('imports one team on its own', async () => {
    const { fake, deps, source } = await setup(['MOB']);
    const report = await runImport(source, OPTIONS, deps);
    expect(report.issues.created).toBe(2);
    expect(fake.issues.map((entry) => entry.title)).toEqual(['App crashes on launch', 'Old splash screen']);
  });

  it('writes nothing in a dry run and says what it would do', async () => {
    const { fake, deps, lines, source } = await setup();
    const report = await runImport(source, { ...OPTIONS, dryRun: true }, deps);
    expect(report.issues.created).toBe(9);
    expect(fake.requests.filter((request) => request.method !== 'GET')).toEqual([]);
    expect(lines).toContain('would    ENG-2 in_review (sub-issue of ENG-1)');
    expect(formatReport(report).join('\n')).toContain(
      'Linear: 9 issues in 2 teams (6 open, 2 completed, 1 canceled; 1 archived), 7 comments',
    );
  });

  it('lists a parent before its sub-issues, so --limit never cuts a sub-issue from its parent', async () => {
    const { source } = await setup();
    const position = new Map(source.issues.map((issue, index) => [issue.ref, index]));
    for (const issue of source.issues) {
      if (issue.parentRef !== null) expect(position.get(issue.parentRef)).toBeLessThan(position.get(issue.ref) ?? 0);
    }
  });

  it('keeps a sub-issue of another project in its own project, and says so', async () => {
    const { fake, deps, lines } = await setup();
    const data = await readFixtures(linear.url, FAKE_LINEAR_KEY);
    const moved = {
      ...data,
      issues: data.issues.map((issue) => (issue.identifier === 'ENG-2' ? { ...issue, project: 'Mobile app' } : issue)),
    };
    const { source } = linearSource(moved, MAPPING);

    const dry = await runImport(source, { ...OPTIONS, dryRun: true }, deps);
    expect(lines).toContain('would    ENG-2 in_review (in Web app, not a sub-issue of ENG-1: that one is in API)');
    expect(dry.apart).toBe(1);

    const report = await runImport(source, OPTIONS, deps);
    expect(report.failures).toEqual([]);
    const child = fake.issues.find((entry) => entry.title === 'Cache the install step');
    expect(child?.project.name).toBe('Web app');
    expect(child?.parent).toBeNull();
    expect(child?.description).toContain('- Linear parents: ENG-1');
    expect(report.subIssues).toBe(2);
    expect((await runVerify(await prepare(source, OPTIONS, deps), 20)).mismatches).toEqual([]);
  });

  it('keeps the names of the states, the estimates and the comment threads', async () => {
    const { fake, deps, source } = await setup();
    fake.estimateScale = 'linear';
    expect(source.issues.filter((issue) => issue.statusName !== undefined)).toHaveLength(8);
    expect(source.issues.filter((issue) => issue.estimate !== undefined)).toHaveLength(2);

    const report = await runImport(source, OPTIONS, deps);
    expect(report.failures).toEqual([]);
    expect(report.estimates.set + report.estimates.left).toBe(2);
    expect(report.estimates.set).toBeGreaterThan(0);
    const replies = fake.issues.flatMap((issue) => issue.comments).filter((entry) => entry.parent_id !== null);
    expect(replies).toHaveLength(1);
  });

  it('says what it could not map', async () => {
    const { notes } = await setup();
    expect(notes).toEqual([
      '  Issues with an assignee: 3. Named in the header, nobody is assigned (the people of Linear are not users of Thrustq)',
      '  Issues in a cycle: 1. In the header, the cycles of Linear are not recreated',
      '  Issues with a due date: 1. In the header, Thrustq has no due dates',
      '  Issues in a Triage state (or one this script does not know): 1. Imported as Backlog',
      '  Labels in a label group: 2. Imported by their own name, the group is dropped',
      '  Parent links that need a second level of sub-issues: 1. The parent is in the header only',
    ]);
  });
});

describe('what changes in Linear between runs', () => {
  it('knows its comments after the title and the authors were renamed, in a run and in a verify', async () => {
    const { deps, source } = await setup();
    await runImport(source, OPTIONS, deps);
    const data = await readFixtures(linear.url, FAKE_LINEAR_KEY);
    const renamed = {
      ...data,
      issues: data.issues.map((issue) => ({
        ...issue,
        comments: issue.comments.map((comment) => ({
          ...comment,
          author: `${comment.author} (renamed)`,
          url: comment.url.replace('#', '/another-title#'),
        })),
      })),
    };
    const after = linearSource(renamed, MAPPING).source;
    const again = await runImport(after, OPTIONS, deps);
    expect(again.comments).toEqual({ created: 0, skipped: 7, failed: 0 });
    const verified = await runVerify(await prepare(after, OPTIONS, deps), 5);
    expect(verified.mismatches).toEqual([]);
  });

  it('does not take one comment for another', async () => {
    const { fake, deps, source } = await setup();
    await runImport(source, OPTIONS, deps);
    for (const entry of fake.issues)
      for (const comment of entry.comments) comment.body = comment.body.replace(/#comment-\w+/, '#comment-ffffffff');
    const verified = await runVerify(await prepare(source, OPTIONS, deps), 5);
    expect(verified.mismatches.map((entry) => entry.problem)).toEqual(
      expect.arrayContaining([expect.stringContaining('3 of 3 comments missing')]),
    );
  });
});

describe('a duplicate state', () => {
  it('counts as canceled', async () => {
    const data = await readFixtures(linear.url, FAKE_LINEAR_KEY);
    const issues = data.issues.map((issue) =>
      issue.identifier === 'ENG-3' ? { ...issue, state: { name: 'Duplicate', type: 'duplicate' } } : issue,
    );
    const { source, counts, notes } = linearSource({ ...data, issues }, MAPPING);
    expect(counts).toMatchObject({ open: 6, canceled: 1 });
    expect(source.issues.find((issue) => issue.ref === 'ENG-3')?.status).toBe('canceled');
    // Not one of the states this script does not know.
    expect(notes).toContain('  Issues in a Triage state (or one this script does not know): 1. Imported as Backlog');
  });
});

describe('a sub-issue under a parent that is not imported', () => {
  const projectOf = (source: ReturnType<typeof linearSource>['source'], ref: string) =>
    source.issues.find((issue) => issue.ref === ref)?.projectKey;

  it('goes where the parent would, when the parent’s team is private and left out', async () => {
    const data = await readFixtures(linear.url, FAKE_LINEAR_KEY);
    // MOB (private) holds the parent of ENG-4, whose team no mapping names.
    const issues = data.issues.map((issue) => {
      if (issue.team.key === 'MOB') return { ...issue, team: { ...issue.team, private: true } };
      return issue.identifier === 'ENG-4' ? { ...issue, parentIdentifier: 'MOB-1' } : issue;
    });
    const { source } = linearSource({ ...data, issues }, MAPPING);
    expect(source.issues.map((issue) => issue.ref)).not.toContain('MOB-1');
    expect(projectOf(source, 'ENG-4')).toBe('Mobile app');
  });

  it('goes where the parent would, when the parent’s team was not asked for', async () => {
    const data = await readFixtures(linear.url, FAKE_LINEAR_KEY);
    const issues = data.issues.map((issue) =>
      issue.identifier === 'ENG-7' ? { ...issue, parentIdentifier: 'OPS-9' } : issue,
    );
    const outsidePlaces = [
      { identifier: 'OPS-9', parentIdentifier: null, project: 'Platform', team: { key: 'OPS', name: 'Operations' } },
    ];
    expect(projectOf(linearSource({ ...data, issues, outsidePlaces }, MAPPING).source, 'ENG-7')).toBe('Platform');
  });

  it('is left out while the parent cannot be read at all', async () => {
    const { fake, deps } = await setup();
    const data = await readFixtures(linear.url, FAKE_LINEAR_KEY);
    const { source } = linearSource({ ...data, outsidePlaces: [] }, MAPPING);
    const report = await runImport(source, OPTIONS, deps);
    expect(report.leftOut).toEqual([
      { ref: 'ENG-7', message: expect.stringContaining('while OPS-9, above it, cannot be read') },
    ]);
    expect(fake.issues).toHaveLength(8);
  });
});

describe('an issue that cannot be read in one run and can in the next', () => {
  // ENG-4 > ENG-5 > ENG-6 and ENG-1 > ENG-2, ENG-3: what Linear gives while one of them is broken.
  const without = async (identifier: string) => {
    linear.fail(identifier, 'state');
    try {
      return linearSource(await readFixtures(linear.url, FAKE_LINEAR_KEY), MAPPING).source;
    } finally {
      linear.heal();
    }
  };

  it('counts as a sub-issue while it cannot: a clean run later puts it under its parent', async () => {
    const { deps, source } = await setup();
    const first = await runImport(await without('ENG-6'), OPTIONS, deps);
    expect(first.failures).toEqual([]);
    expect(first.issues.created).toBe(8);

    const second = await runImport(source, OPTIONS, deps);
    expect(second.failures).toEqual([]);
    expect(second.issues).toEqual({ created: 1, skipped: 8, failed: 0 });
    expect(second.subIssues).toBe(1);
    expect((await runVerify(await prepare(source, OPTIONS, deps), 5)).mismatches).toEqual([]);
  });

  it('keeps its sub-issues out until it is there', async () => {
    const { deps, source } = await setup();
    const first = await runImport(await without('ENG-1'), OPTIONS, deps);
    expect(first.leftOut.map((entry) => entry.ref)).toEqual(['ENG-2', 'ENG-3']);
    expect(first.issues).toEqual({ created: 6, skipped: 0, failed: 0 });

    const second = await runImport(source, OPTIONS, deps);
    expect(second.failures).toEqual([]);
    // ENG-6 went under ENG-5 in the first run.
    expect(second.subIssues).toBe(2);
    expect((await runVerify(await prepare(source, OPTIONS, deps), 5)).mismatches).toEqual([]);
  });

  it('keeps out what it would have placed, until it can be read', async () => {
    const { fake, deps, source } = await setup();
    const first = await runImport(await without('ENG-4'), OPTIONS, deps);
    expect(first.failures).toEqual([]);
    // ENG-5 has a sub-issue, so it is top-level, in the project ENG-4 would be in; ENG-6 goes with it.
    expect(first.leftOut.map((entry) => entry.ref)).toEqual(['ENG-5', 'ENG-6']);
    expect(first.issues).toEqual({ created: 6, skipped: 0, failed: 0 });
    expect(fake.issues.map((entry) => entry.title)).not.toContain('Speed up the avatar request');

    const second = await runImport(source, OPTIONS, deps);
    expect(second.failures).toEqual([]);
    expect(second.leftOut).toEqual([]);
    expect(second.issues).toEqual({ created: 3, skipped: 6, failed: 0 });
    expect((await runVerify(await prepare(source, OPTIONS, deps), 5)).mismatches).toEqual([]);
  });

  it('leaves its sub-issues checked and completed when it is in Thrustq already', async () => {
    const { deps, source } = await setup();
    await runImport(source, OPTIONS, deps);
    const broken = await without('ENG-1');
    const added = { id: 'new', label: 'new', body: '**Ada** commented\n\nLater', marker: '**Ada** commented' };
    const later = {
      ...broken,
      issues: broken.issues.map((issue) => (issue.ref === 'ENG-2' ? { ...issue, comments: [added] } : issue)),
    };
    const again = await runImport(later, OPTIONS, deps);
    expect(again.leftOut).toEqual([]);
    expect(again.comments.created).toBe(1);
    const verified = await runVerify(await prepare(later, OPTIONS, deps), 5);
    expect(verified).toMatchObject({ checked: 8, mismatches: [] });
  });
});

describe('issues in the trash', () => {
  it('are counted in what Thrustq has no place for', async () => {
    const data = await readFixtures(linear.url, FAKE_LINEAR_KEY);
    const { notes } = linearSource({ ...data, trashed: 2 }, MAPPING);
    expect(notes).toContain('  Issues in the trash: 2. Left out, not imported');
  });
});
