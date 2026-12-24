import { describe, expect, it } from 'vitest';
import { parseMentions } from '../../../packages/shared/src/mention.ts';
import { createdId, idempotencyKey, ThrustqClient } from './client.ts';
import { formatReport, formatVerify, hasFailed } from './report.ts';
import { type ImportOptions, PreflightError, prepare, runImport } from './run.ts';
import type { ImportSource, PlannedIssue } from './source.ts';
import { FakeThrustq, TOKEN } from './test-support.ts';
import { headerLine, type Mapping, parseHeader } from './text.ts';
import { runVerify } from './verify.ts';

// A source that is not GitHub: ids are keys like ENG-1, there is a priority, and the key prefix is its own. If the core
// leaned on anything of GitHub, these tests would not pass.

const SCOPE = 'acme-team';
const MAPPING: Mapping = { triageTeam: 'Core', projects: { Platform: 'API' } };
const OPTIONS: ImportOptions = { dryRun: false, limit: null, workspaceId: null };

const url = (ref: string) => `https://tracker.example/${SCOPE}/${ref}`;

function issue(ref: string, patch: Partial<PlannedIssue> = {}): PlannedIssue {
  return {
    ref,
    title: `Issue ${ref}`,
    description: `${headerLine('Tracker', ref, url(ref))}\n\nBody of ${ref}`,
    status: 'todo',
    labels: [],
    parentRef: null,
    projectKey: null,
    comments: [],
    ...patch,
  };
}

const comment = (id: string, who = 'ada') => ({
  id,
  label: `comment ${id}`,
  body: `**${who}** commented · ${id}\n\nText ${id}`,
  marker: `**${who}** commented · ${id}`,
});

const ISSUES: PlannedIssue[] = [
  issue('ENG-1', { priority: 'high', labels: [{ name: 'Bug', color: 'red' }], projectKey: 'platform' }),
  issue('ENG-2', {
    parentRef: 'ENG-1',
    status: 'in_progress',
    priority: 'urgent',
    labels: [{ name: 'Bug', color: 'blue' }],
    comments: [comment('c1'), comment('c2')],
  }),
  issue('ENG-3', { status: 'canceled', priority: 'none' }),
];

function source(issues: readonly PlannedIssue[] = ISSUES, droppedLinks: readonly string[] = ['ENG-3']): ImportSource {
  return {
    name: 'Tracker',
    keyPrefix: 'trk-import',
    scope: SCOPE,
    summary: `Tracker: ${issues.length} issues`,
    issues,
    droppedLinks,
    labelOf: (ref) => ref,
    refOfHeader: (description) => {
      const found = parseHeader('Tracker', description);
      return found && found.url === url(found.id) ? found.id : null;
    },
  };
}

const unlabelled = (planned: PlannedIssue): PlannedIssue => ({ ...planned, labels: [] });

function setup(fake = new FakeThrustq()) {
  const lines: string[] = [];
  const client = new ThrustqClient({
    baseUrl: 'http://localhost:3000',
    token: TOKEN,
    fetch: fake.fetch,
    sleep: async () => {},
    // Retries count as writes, and with no real sleep the pacing would wait out the minute.
    writesPerMinute: 10_000,
  });
  const deps = { client, mapping: MAPPING, out: (line: string) => lines.push(line) };
  return { fake, lines, deps };
}

const writes = (fake: FakeThrustq) => fake.requests.filter((request) => request.method === 'POST');

describe('the run, with a source that is not GitHub', () => {
  it('makes the issues with their status, priority, labels, parent, project and comments, under the source’s own keys', async () => {
    const { fake, lines, deps } = setup();
    const report = await runImport(source(), OPTIONS, deps);
    expect(report.failures).toEqual([]);
    expect(report.issues).toEqual({ created: 3, skipped: 0, failed: 0 });
    expect(report.comments).toEqual({ created: 2, skipped: 0, failed: 0 });
    expect(report.labels).toEqual({ created: 1, existing: 0, failed: 0 });
    expect(report.subIssues).toBe(1);
    expect(Object.fromEntries(report.byProject)).toEqual({ API: 2, Triage: 1 });

    const byTitle = (title: string) => fake.issues.find((entry) => entry.title === title);
    expect(byTitle('Issue ENG-2')?.parent?.key).toBe(byTitle('Issue ENG-1')?.key);
    expect(byTitle('Issue ENG-1')?.project.name).toBe('API');
    expect(byTitle('Issue ENG-2')?.status).toBe('in_progress');
    expect(byTitle('Issue ENG-1')?.priority).toBe('high');
    expect(byTitle('Issue ENG-3')?.status).toBe('canceled');
    // The first issue with a label sets its colour.
    expect(fake.labels).toMatchObject([{ name: 'Bug', color: 'red' }]);
    expect(lines.filter((line) => line.startsWith('created  ENG-'))).toHaveLength(3);
    expect(writes(fake).every((request) => /^trk-import-[0-9a-f]{12}-\S+$/.test(request.key ?? ''))).toBe(true);
    expect(writes(fake).some((request) => /^trk-import-[0-9a-f]{12}-iENG-1$/.test(request.key ?? ''))).toBe(true);
  });

  it('sends no priority when the source has none', async () => {
    const { fake, deps } = setup();
    await runImport(source([issue('ENG-1')]), OPTIONS, deps);
    const created = fake.requests.find((request) => request.path.endsWith('/issues') && request.method === 'POST');
    expect(created?.body).not.toHaveProperty('priority');
  });

  it('finds what an earlier run made by the header, and a second run writes nothing', async () => {
    const { fake, lines, deps } = setup();
    await runImport(source(), OPTIONS, deps);
    const before = fake.requests.filter((request) => request.method === 'POST').length;
    const again = await runImport(source(), OPTIONS, deps);
    expect(again.issues).toEqual({ created: 0, skipped: 3, failed: 0 });
    expect(again.comments).toEqual({ created: 0, skipped: 2, failed: 0 });
    expect(fake.requests.filter((request) => request.method === 'POST').length).toBe(before);
    expect(lines).toContain('skip     ENG-2 is API-2');
  });

  it('takes an issue with the header for its own only when the token’s person made it', async () => {
    const { fake, lines, deps } = setup();
    // Somebody else's issue that starts with the header of ENG-2, made before the import ran.
    await deps.client.post(
      `/api/workspaces/${fake.workspaceId}/issues`,
      { title: 'By hand', description: issue('ENG-2').description, team_id: fake.teamId },
      'by-hand',
    );
    const byHand = fake.issues[0];
    if (!byHand) throw new Error('not made');
    byHand.creator = { id: 'u2', name: 'Bo' };

    const report = await runImport(source(), OPTIONS, deps);
    expect(report.issues).toEqual({ created: 3, skipped: 0, failed: 0 });
    expect(report.comments).toEqual({ created: 2, skipped: 0, failed: 0 });
    expect(byHand.comments).toEqual([]);
    expect(byHand.labels).toEqual([]);
    expect(lines).toContain(
      `warning: Tracker ENG-2: ${byHand.key} has its header, but Bo made it, not the token’s person: it is left alone`,
    );
    expect((await runVerify(await prepare(source(), OPTIONS, deps), 5)).mismatches).toEqual([]);
  });

  it('takes an issue under the id a run would give it for its own only when the token’s person made it', async () => {
    const { fake, lines, deps } = setup();
    await deps.client.post(
      `/api/workspaces/${fake.workspaceId}/issues`,
      { title: 'By hand', description: 'No header', team_id: fake.teamId },
      'by-hand',
    );
    const byHand = fake.issues[0];
    if (!byHand) throw new Error('not made');
    // Another person’s issue under the id a run would give.
    byHand.id = createdId('u1', idempotencyKey('trk-import', SCOPE, 'iENG-2'), 'issue');
    byHand.creator = { id: 'u2', name: 'Bo' };

    const report = await runImport(source(), OPTIONS, deps);
    expect(report.issues).toEqual({ created: 3, skipped: 0, failed: 0 });
    expect(byHand.comments).toEqual([]);
    expect(byHand.labels).toEqual([]);
    expect(lines).toContain(
      `warning: Tracker ENG-2: ${byHand.key} has its id, but Bo made it, not the token’s person: it is left alone`,
    );
  });

  it('takes the issue the import made over an older one of the same person that got its header typed in', async () => {
    const { fake, lines, deps } = setup();
    await deps.client.post(
      `/api/workspaces/${fake.workspaceId}/issues`,
      { title: 'Older', description: 'Something else', team_id: fake.teamId },
      'older',
    );
    const older = fake.issues[0];
    if (!older) throw new Error('not made');
    await runImport(source(), OPTIONS, deps);
    // The header of ENG-2 is added to it afterwards.
    older.description = issue('ENG-2').description;
    const made = fake.issues.find((entry) => entry !== older && entry.description === older.description);
    if (!made) throw new Error('not imported');
    const comments = made.comments.length;
    expect(comments).toBeGreaterThan(0);

    await runImport(source(), OPTIONS, deps);
    expect(older.comments).toEqual([]);
    expect(made.comments).toHaveLength(comments);
    expect(lines).toContain(
      `warning: Tracker ENG-2: ${older.key} has its header, but the import did not make it: it is left alone`,
    );

    // Also when the header of the imported one is gone.
    made.description = 'Rewritten';
    await runImport(source(), OPTIONS, deps);
    expect(older.comments).toEqual([]);
    expect(made.comments).toHaveLength(comments);
  });

  it('writes nothing into the person’s own issue that got a header typed in before the first import', async () => {
    const { fake, lines, deps } = setup();
    await deps.client.post(
      `/api/workspaces/${fake.workspaceId}/issues`,
      { title: 'By hand', description: issue('ENG-2').description, team_id: fake.teamId },
      'by-hand',
    );
    const byHand = fake.issues[0];
    if (!byHand) throw new Error('not made');

    const report = await runImport(source(), OPTIONS, deps);
    expect(report.issues).toEqual({ created: 3, skipped: 0, failed: 0 });
    expect(report.comments).toEqual({ created: 2, skipped: 0, failed: 0 });
    expect(byHand.comments).toEqual([]);
    expect(byHand.labels).toEqual([]);
    expect(lines).toContain(
      `warning: Tracker ENG-2: ${byHand.key} has its header, but the import did not make it: it is left alone`,
    );
    expect((await runVerify(await prepare(source(), OPTIONS, deps), 5)).mismatches).toEqual([]);
  });

  it('adds a comment whose first line somebody else has already typed', async () => {
    const { fake, deps } = setup();
    const marker = '**Ann** commented · c1';
    const comments = [{ id: 'c1', label: 'comment c1', marker, body: `${marker}\n\nthe real one` }];
    await runImport(source([issue('ENG-1', { comments: [] })]), OPTIONS, deps);
    const [target] = fake.issues;
    if (!target) throw new Error('not made');
    target.comments.push({
      id: 'typed',
      author: { id: 'u2', name: 'Bo' },
      body: `${marker}\n\nnot it`,
      parent_id: null,
    });

    const whole = source([issue('ENG-1', { comments })]);
    expect((await runVerify(await prepare(whole, OPTIONS, deps), 5)).mismatches).not.toEqual([]);
    const again = await runImport(whole, OPTIONS, deps);
    expect(again.comments).toEqual({ created: 1, skipped: 0, failed: 0 });
    expect((await runVerify(await prepare(whole, OPTIONS, deps), 5)).mismatches).toEqual([]);
  });

  it('writes no text of a source that Thrustq would read as a mention', async () => {
    const { fake, deps } = setup();
    const id = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
    const mention = `[@Ann](mention:${id})`;
    const marker = `**${mention}** commented · c1`;
    const hostile = issue('ENG-1', {
      description: `${headerLine('Tracker', 'ENG-1', url('ENG-1'))}\n\n- Reporter: ${mention}\n\n${mention}\n\n\`\`\`\n${mention}\n\`\`\``,
      comments: [
        { id: 'c1', label: 'comment c1', marker, body: `${marker}\n\nsee ${mention.toUpperCase()} ${mention}` },
      ],
    });
    await runImport(source([hostile]), OPTIONS, deps);
    const made = fake.issues[0];
    expect(parseMentions(made?.description ?? '')).toEqual([]);
    expect(made?.comments.flatMap((entry) => parseMentions(entry.body))).toEqual([]);
    // The text is still there to read, and a second run knows its comment again.
    expect(made?.description).toContain(`[@Ann](Mention:${id})`);
    const again = await runImport(source([hostile]), OPTIONS, deps);
    expect(again.comments).toEqual({ created: 0, skipped: 1, failed: 0 });
    expect((await runVerify(await prepare(source([hostile]), OPTIONS, deps), 5)).mismatches).toEqual([]);
  });

  it('keeps the writes of another scope apart: other keys, and an issue it does not recognise is not skipped', async () => {
    const { fake, deps } = setup();
    await runImport(source(), OPTIONS, deps);
    const other = { ...source(), scope: 'other-team', refOfHeader: () => null };
    const report = await runImport(other, OPTIONS, deps);
    expect(report.issues).toEqual({ created: 3, skipped: 0, failed: 0 });
    expect(fake.issues).toHaveLength(6);
  });

  it('writes nothing in a dry run, and says what it would do', async () => {
    const { fake, lines, deps } = setup();
    const report = await runImport(source(), { ...OPTIONS, dryRun: true }, deps);
    expect(fake.requests.filter((request) => request.method === 'POST')).toEqual([]);
    expect(report.issues.created).toBe(3);
    expect(lines).toContain('would    ENG-2 in_progress (sub-issue of ENG-1)');
    const text = formatReport(report).join('\n');
    expect(text).toContain('DRY RUN, nothing was written. Import of acme-team into Acme');
    expect(text).toContain('Tracker: 3 issues');
    expect(text).toContain("Parent links Tracker has that Thrustq's one level cannot keep");
  });

  it('keeps to --limit, and a repeat finishes the rest', async () => {
    const { fake, deps } = setup();
    const first = await runImport(source(), { ...OPTIONS, limit: 2 }, deps);
    expect(first.issues.created).toBe(2);
    expect(fake.issues).toHaveLength(2);
    const second = await runImport(source(), OPTIONS, deps);
    expect(second.issues).toEqual({ created: 1, skipped: 2, failed: 0 });
  });

  it('stops before writing when the team or a project of the mapping is missing', async () => {
    const { fake, deps } = setup();
    const bad = { ...deps, mapping: { triageTeam: 'Nobody', projects: { Platform: 'NOPE' } } };
    await expect(runImport(source(), OPTIONS, bad)).rejects.toBeInstanceOf(PreflightError);
    expect(writes(fake)).toEqual([]);
  });

  it('refuses a source that lists a sub-issue before its parent, before writing, in a dry run too', async () => {
    const wrong = [issue('ENG-2', { parentRef: 'ENG-1' }), issue('ENG-1')];
    for (const dryRun of [true, false]) {
      const { fake, deps } = setup();
      const error = await runImport(source(wrong), { ...OPTIONS, dryRun }, deps).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(PreflightError);
      expect((error as PreflightError).problems.join(' ')).toMatch(
        /parent before its sub-issues \(first wrong: ENG-2\)/,
      );
      expect(writes(fake)).toEqual([]);
    }
  });

  it('accepts a parent that is not in the list', async () => {
    const { deps } = setup();
    await expect(prepare(source([issue('ENG-2', { parentRef: 'ENG-9' })]), OPTIONS, deps)).resolves.toBeDefined();
  });

  it('stops at a token that is refused, and at ten failures in a row', async () => {
    const refused = setup();
    refused.fake.failWhen = (method) =>
      method === 'POST'
        ? new Response(JSON.stringify({ code: 'forbidden', message: 'Read only' }), { status: 403 })
        : null;
    const stopped = await runImport(source(), OPTIONS, refused.deps);
    expect(stopped.aborted).toContain('The token is not accepted for writing');
    expect(hasFailed(stopped)).toBe(true);
    expect(stopped.aborted).not.toContain(TOKEN);

    const broken = setup();
    broken.fake.failWhen = (method, path) =>
      method === 'POST' && path.endsWith('/issues') ? new Response('{}', { status: 500 }) : null;
    const many = Array.from({ length: 12 }, (_, index) => issue(`ENG-${index + 1}`));
    const aborted = await runImport(source(many, []), OPTIONS, broken.deps);
    expect(aborted.issues.failed).toBe(10);
    expect(aborted.aborted).toMatch(/10 failures in a row/);
  });

  const RELATED: PlannedIssue[] = [
    // The first issue points at one that is made after it.
    issue('ENG-1', { relations: [{ type: 'blocked_by', ref: 'ENG-3' }] }),
    issue('ENG-2', { relations: [{ type: 'related', ref: 'ENG-9' }] }),
    issue('ENG-3', { relations: [{ type: 'blocks', ref: 'ENG-1' }] }),
  ];

  it('makes the relations after all the issues, once each, and says which have no other end', async () => {
    const { fake, lines, deps } = setup();
    const report = await runImport(source(RELATED), OPTIONS, deps);
    expect(report.failures).toEqual([]);
    expect(report.relations).toEqual({ created: 1, skipped: 0, failed: 0, missing: 1 });
    const last = writes(fake).at(-1);
    const id = (title: string) => fake.issues.find((entry) => entry.title === title)?.id;
    expect(last).toMatchObject({
      path: `/api/issues/${id('Issue ENG-3')}/relations`,
      body: { type: 'blocks', related_issue: id('Issue ENG-1') },
    });
    expect(last?.key).toMatch(/^trk-import-[0-9a-f]{12}-r-blocks-ENG-3-ENG-1-[0-9a-f]{12}$/);
    expect(lines).toContain('created  ENG-3 blocks ENG-1');
    expect(formatReport(report)).toContain(
      'Relations: 1 created, 0 skipped (already there), 0 failed, 1 not made (the other issue is not in Thrustq)',
    );
  });

  it('adds a relation in the run that brings its second issue, and never again', async () => {
    const { fake, deps } = setup();
    const first = await runImport(source(RELATED), { ...OPTIONS, limit: 2 }, deps);
    expect(first.relations).toEqual({ created: 0, skipped: 0, failed: 0, missing: 2 });
    const second = await runImport(source(RELATED), OPTIONS, deps);
    expect(second.relations).toEqual({ created: 1, skipped: 0, failed: 0, missing: 1 });
    const before = writes(fake).length;
    const third = await runImport(source(RELATED), OPTIONS, deps);
    expect(third.relations).toEqual({ created: 0, skipped: 1, failed: 0, missing: 1 });
    expect(writes(fake)).toHaveLength(before);
    expect(fake.relations).toHaveLength(1);
  });

  it('counts the relations of a dry run, before and after the issues exist', async () => {
    const { fake, lines, deps } = setup();
    const before = await runImport(source(RELATED), { ...OPTIONS, dryRun: true }, deps);
    expect(before.relations).toEqual({ created: 1, skipped: 0, failed: 0, missing: 1 });
    expect(lines).toContain('would    ENG-3 blocks ENG-1');
    expect(writes(fake)).toEqual([]);
    await runImport(source(RELATED), OPTIONS, deps);
    const after = await runImport(source(RELATED), { ...OPTIONS, dryRun: true }, deps);
    expect(after.relations).toEqual({ created: 0, skipped: 1, failed: 0, missing: 1 });
  });

  it('lists a relation that failed, and a verify sees it is missing until a run makes it', async () => {
    const { fake, deps } = setup();
    fake.failWhen = (method, path) =>
      method === 'POST' && path.endsWith('/relations')
        ? new Response(JSON.stringify({ code: 'conflict', message: 'The project is archived' }), { status: 409 })
        : null;
    const report = await runImport(source(RELATED), OPTIONS, deps);
    expect(report.relations).toEqual({ created: 0, skipped: 0, failed: 1, missing: 1 });
    expect(report.failures.map((failure) => failure.what)).toEqual(['relation ENG-3 blocks ENG-1']);
    expect(hasFailed(report)).toBe(true);

    const verified = await runVerify(await prepare(source(RELATED), OPTIONS, deps), 20);
    expect(verified.mismatches).toEqual([
      { ref: 'ENG-3', issue: 'ENG-3', problem: expect.stringMatching(/^relation is missing: blocks ENG-1 \(/) },
    ]);

    // The project is restored: the API still has the refusal under the key that got it, so the next run sends another.
    fake.failWhen = () => null;
    const mended = await runImport(source(RELATED), OPTIONS, deps);
    expect(mended.relations).toEqual({ created: 1, skipped: 0, failed: 0, missing: 1 });
    expect((await runVerify(await prepare(source(RELATED), OPTIONS, deps), 20)).mismatches).toEqual([]);
  });

  it('makes a relation again after someone removed it, though the API still has the first answer', async () => {
    const { fake, deps } = setup();
    await runImport(source(RELATED), OPTIONS, deps);
    fake.relations = [];
    const again = await runImport(source(RELATED), OPTIONS, deps);
    expect(again.relations).toEqual({ created: 1, skipped: 0, failed: 0, missing: 1 });
    expect(fake.relations).toHaveLength(1);
  });

  it('retries one request under one key', async () => {
    const { fake, deps } = setup();
    let answers = 0;
    fake.failWhen = (method, path) =>
      method === 'POST' && path.endsWith('/relations') && answers++ === 0 ? new Response('{}', { status: 502 }) : null;
    const report = await runImport(source(RELATED), OPTIONS, deps);
    expect(report.relations).toMatchObject({ created: 1, failed: 0 });
    const keys = writes(fake)
      .filter((request) => request.path.endsWith('/relations'))
      .map((request) => request.key);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(1);
  });

  it('adds a label again that was refused, or removed, in an earlier run', async () => {
    const { fake, deps } = setup();
    await runImport(source(), OPTIONS, deps);
    const first = () => fake.issues.find((entry) => entry.title === 'Issue ENG-1');
    const strip = () => {
      const found = first();
      if (found) found.labels = [];
    };
    strip();
    fake.failWhen = (method, path) =>
      method === 'POST' && path.endsWith('/labels')
        ? new Response(JSON.stringify({ code: 'conflict', message: 'The project is archived' }), { status: 409 })
        : null;
    expect((await runImport(source(), OPTIONS, deps)).labels.failed).toBe(1);
    fake.failWhen = () => null;
    expect((await runImport(source(), OPTIONS, deps)).labelsAttached).toBe(1);
    strip();
    expect((await runImport(source(), OPTIONS, deps)).labelsAttached).toBe(1);
    expect(first()?.labels.map((label) => label.name)).toEqual(['Bug']);
  });

  // ENG-1 is related to eleven issues, and one relation between two others is listed after all of those.
  const MANY: PlannedIssue[] = Array.from({ length: 12 }, (_, index) =>
    issue(`ENG-${index + 1}`, {
      relations:
        index === 0
          ? Array.from({ length: 11 }, (_, other) => ({ type: 'blocks' as const, ref: `ENG-${other + 2}` }))
          : index === 1
            ? [{ type: 'blocks', ref: 'ENG-3' }]
            : [],
    }),
  );
  const refuseThoseOfTheFirst = (fake: FakeThrustq, status: number) => {
    fake.failWhen = (method, path) => {
      const first = fake.issues.find((entry) => entry.title === 'Issue ENG-1');
      return method === 'POST' && path === `/api/issues/${first?.id}/relations`
        ? new Response(JSON.stringify({ code: 'conflict', message: 'The project is archived' }), { status })
        : null;
    };
  };

  it('goes on past any number of refused relations to the ones that can be made', async () => {
    const { fake, deps } = setup();
    refuseThoseOfTheFirst(fake, 409);
    const report = await runImport(source(MANY), OPTIONS, deps);
    expect(report.aborted).toBeNull();
    expect(report.relations).toEqual({ created: 1, skipped: 0, failed: 11, missing: 0 });
  });

  it('still stops after ten relation failures in a row that are not refusals of the data', async () => {
    const { fake, deps } = setup();
    refuseThoseOfTheFirst(fake, 500);
    const report = await runImport(source(MANY), OPTIONS, deps);
    expect(report.aborted).toMatch(/10 failures in a row/);
    expect(report.relations).toMatchObject({ created: 0, failed: 10 });
  });

  it('finishes the relations of a run that stopped among them, with none twice', async () => {
    const { fake, deps } = setup();
    let sent = 0;
    fake.failWhen = (method, path) =>
      method === 'POST' && path.endsWith('/relations') && ++sent > 4
        ? new Response(JSON.stringify({ code: 'forbidden', message: 'Read only' }), { status: 403 })
        : null;
    const stopped = await runImport(source(MANY), OPTIONS, deps);
    expect(stopped.aborted).toContain('The token is not accepted for writing');
    expect(stopped.relations).toMatchObject({ created: 4, failed: 0 });
    expect(fake.relations).toHaveLength(4);

    fake.failWhen = () => null;
    const rest = await runImport(source(MANY), OPTIONS, deps);
    expect(rest.aborted).toBeNull();
    expect(rest.issues).toEqual({ created: 0, skipped: 12, failed: 0 });
    expect(rest.relations).toEqual({ created: 8, skipped: 4, failed: 0, missing: 0 });
    expect(fake.relations).toHaveLength(12);
  });

  // What the source has after it changed: other titles, and another first line of every comment (in Linear and Jira the
  // link in it names the title). The same keys go out with other bodies, which the API refuses (422).
  const renamed = (issues: readonly PlannedIssue[]): PlannedIssue[] =>
    issues.map((planned) => ({
      ...planned,
      title: `${planned.title}, renamed`,
      comments: planned.comments.map((entry) => comment(entry.id, 'grace')),
    }));

  it('takes what an earlier run made under a key as there, when it is not found and the source changed', async () => {
    const { fake, lines, deps } = setup();
    await runImport(source(), OPTIONS, deps);
    // Someone rewrote every description in Thrustq, so no header says where an issue came from.
    for (const entry of fake.issues) entry.description = 'Tracker: rewritten';
    // And the lookup by id misses it, as for a run alongside that made it after this one looked.
    fake.failWhen = (method, path) =>
      method === 'GET' && path.startsWith('/api/issues/') && path.includes('workspace_id=')
        ? new Response(JSON.stringify({ code: 'not_found', message: 'Issue not found' }), { status: 404 })
        : null;
    const again = await runImport(source(renamed(ISSUES)), OPTIONS, deps);
    expect(again.failures).toEqual([]);
    expect(again.issues).toEqual({ created: 0, skipped: 3, failed: 0 });
    expect(again.comments).toEqual({ created: 0, skipped: 2, failed: 0 });
    expect(lines).toContainEqual(expect.stringMatching(/^skip {5}ENG-2 is API-2 /));
    expect(fake.issues).toHaveLength(3);
    expect(fake.issues.flatMap((entry) => entry.comments)).toHaveLength(2);
  });

  it('counts a comment as skipped when it was deleted in Thrustq and the source changed it since', async () => {
    const { fake, deps } = setup();
    await runImport(source(), OPTIONS, deps);
    for (const entry of fake.issues) entry.comments = [];
    const again = await runImport(source(renamed(ISSUES)), OPTIONS, deps);
    expect(again.failures).toEqual([]);
    expect(again.comments).toEqual({ created: 0, skipped: 2, failed: 0 });
    expect(fake.issues.flatMap((entry) => entry.comments)).toHaveLength(0);
  });

  it('does not make a comment twice, nor count it as made, when the source changed its first line', async () => {
    const { fake, deps } = setup();
    await runImport(source(), OPTIONS, deps);
    const again = await runImport(source(renamed(ISSUES)), OPTIONS, deps);
    expect(again.failures).toEqual([]);
    expect(again.comments).toEqual({ created: 0, skipped: 2, failed: 0 });
    expect(fake.issues.flatMap((entry) => entry.comments)).toHaveLength(2);
  });

  it('posts nothing for a comment known by its id alone, or by its link alone', async () => {
    const by = (who: string): PlannedIssue[] => [
      issue('ENG-1', {
        comments: ['c1', 'c2'].map((id) => ({ ...comment(id, who), markerPattern: new RegExp(`· ${id}$`) })),
      }),
    ];
    const { fake, deps } = setup();
    await runImport(source(by('ada'), []), OPTIONS, deps);
    const [first, second] = fake.issues[0]?.comments ?? [];
    // The first line was rewritten in Thrustq: only the id says which comment this is.
    if (first) first.body = 'Rewritten';
    // Under an id this run cannot derive: only the link in the first line says which.
    if (second) second.id = 'made-by-hand';
    const sent = writes(fake).length;

    const report = await runImport(source(by('grace'), []), OPTIONS, deps);
    expect(report.comments).toEqual({ created: 0, skipped: 2, failed: 0 });
    expect(writes(fake)).toHaveLength(sent);
  });

  it('lists a comment that was refused and then changed, and goes on to the relations', async () => {
    // Two issues with six comments each: a new issue between them keeps the first run from stopping at ten refusals.
    const six = (prefix: string) => Array.from({ length: 6 }, (_, index) => comment(`${prefix}${index + 1}`));
    const talkative = [issue('ENG-1', { comments: six('a') }), issue('ENG-2', { comments: six('b') })];
    const related = [
      ...talkative,
      issue('ENG-3', { relations: [{ type: 'blocks', ref: 'ENG-1' }] }),
    ] satisfies PlannedIssue[];
    const { fake, deps } = setup();
    fake.failWhen = (method, path) =>
      method === 'POST' && path.endsWith('/comments')
        ? new Response(JSON.stringify({ code: 'conflict', message: 'The project is archived' }), { status: 409 })
        : null;
    expect((await runImport(source(talkative), OPTIONS, deps)).comments.failed).toBe(12);
    fake.failWhen = () => null;
    const again = await runImport(source(renamed(related)), OPTIONS, deps);
    expect(again.aborted).toBeNull();
    expect(again.comments).toEqual({ created: 0, skipped: 0, failed: 12 });
    expect(again.failures[0]?.message).toContain('idempotency_key_reused');
    expect(again.relations).toMatchObject({ created: 1, failed: 0 });
  });

  // One issue with more comments than the failures in a row that stop a run, and one relation between two others.
  const TALKATIVE: PlannedIssue[] = [
    issue('ENG-1', { comments: Array.from({ length: 11 }, (_, index) => comment(`c${index + 1}`)) }),
    issue('ENG-2', { relations: [{ type: 'blocks', ref: 'ENG-3' }] }),
    issue('ENG-3'),
  ];
  const commentsOf = (fake: FakeThrustq) => fake.issues.flatMap((entry) => entry.comments);

  it('makes the relations in a later run though the comments keep their 409', async () => {
    const { fake, deps } = setup();
    fake.failWhen = (method, path) =>
      method === 'POST' && /\/(comments|relations)$/.test(path)
        ? new Response(JSON.stringify({ code: 'conflict', message: 'The project is archived' }), { status: 409 })
        : null;
    const first = await runImport(source(TALKATIVE), OPTIONS, deps);
    expect(first.aborted).toBeNull();
    expect(first.comments).toEqual({ created: 0, skipped: 0, failed: 11 });

    // The project is restored. The comments keep their keys, so the API repeats the refusals it stored under them.
    fake.failWhen = () => null;
    const later = await runImport(source(TALKATIVE), OPTIONS, deps);
    expect(later.aborted).toBeNull();
    expect(later.comments).toEqual({ created: 0, skipped: 0, failed: 11 });
    expect(later.relations).toEqual({ created: 1, skipped: 0, failed: 0, missing: 0 });
    expect(fake.relations).toHaveLength(1);

    // The API forgets a key after 30 days: then the comments are made, each once.
    fake.refusals.clear();
    expect((await runImport(source(TALKATIVE), OPTIONS, deps)).comments.created).toBe(11);
    expect(commentsOf(fake)).toHaveLength(11);
  });

  it('goes on past comments deleted in Thrustq, and does not bring them back', async () => {
    const { fake, deps } = setup();
    await runImport(source(TALKATIVE), OPTIONS, deps);
    for (const entry of fake.issues) entry.comments = [];
    fake.relations = [];
    const again = await runImport(source(TALKATIVE), OPTIONS, deps);
    expect(again.aborted).toBeNull();
    expect(again.comments).toEqual({ created: 0, skipped: 0, failed: 11 });
    expect(again.relations).toMatchObject({ created: 1, failed: 0 });
    expect(commentsOf(fake)).toEqual([]);

    // With the keys forgotten the API answers 409, since a deleted comment's id stays taken.
    fake.forget();
    const later = await runImport(source(TALKATIVE), OPTIONS, deps);
    expect(later.comments).toEqual({ created: 0, skipped: 0, failed: 11 });
    expect(later.failures[0]?.message).toBe('409 conflict: This id is already in use');
    expect(commentsOf(fake)).toEqual([]);
  });

  it('still stops after ten comment failures in a row that are not refusals of the data', async () => {
    const { fake, deps } = setup();
    fake.failWhen = (method, path) =>
      method === 'POST' && path.endsWith('/comments') ? new Response('{}', { status: 500 }) : null;
    const report = await runImport(source(TALKATIVE), OPTIONS, deps);
    expect(report.aborted).toMatch(/10 failures in a row/);
    expect(report.comments).toMatchObject({ created: 0, failed: 10 });
  });

  it('counts a refused comment neither towards the failures in a row nor as the end of them', async () => {
    const { fake, deps } = setup();
    // Nine comments fail, the tenth is refused by a rule of the data, the eleventh fails.
    fake.failWhen = (method, path, body) =>
      method === 'POST' && path.endsWith('/comments')
        ? new Response('{}', { status: (body as { body: string }).body.includes('c10') ? 409 : 500 })
        : null;
    const report = await runImport(source(TALKATIVE), OPTIONS, deps);
    expect(report.aborted).toMatch(/10 failures in a row/);
    expect(report.comments).toMatchObject({ created: 0, failed: 11 });
    expect(report.relations.created).toBe(0);
  });

  it('counts a refused relation neither towards the failures in a row nor as the end of them', async () => {
    const { fake, deps } = setup();
    // The tenth relation of the list, ENG-1 blocks ENG-11, is refused. The others meet a server that fails.
    fake.failWhen = (method, path, body) => {
      if (method !== 'POST' || !path.endsWith('/relations')) return null;
      const tenth = fake.issues.find((entry) => entry.title === 'Issue ENG-11');
      return new Response('{}', {
        status: (body as { related_issue: string }).related_issue === tenth?.id ? 409 : 500,
      });
    };
    const report = await runImport(source(MANY), OPTIONS, deps);
    expect(report.aborted).toMatch(/10 failures in a row/);
    expect(report.relations).toMatchObject({ created: 0, failed: 11 });
  });

  // More issues than the failures in a row that stop a run, each with a comment, and one relation.
  const EDITED: PlannedIssue[] = Array.from({ length: 12 }, (_, index) =>
    issue(`ENG-${index + 1}`, {
      comments: [comment(`c${index + 1}`)],
      relations: index === 0 ? [{ type: 'blocks', ref: 'ENG-2' }] : [],
    }),
  );

  it.each([
    ['while the API has the keys', false],
    ['after the API has forgotten the keys', true],
  ])('skips what it made though the headers and first lines were rewritten, %s', async (_, forgotten) => {
    const { fake, deps } = setup();
    await runImport(source(EDITED), OPTIONS, deps);
    for (const entry of fake.issues) entry.description = 'Rewritten';
    for (const entry of commentsOf(fake)) entry.body = 'Rewritten';
    fake.relations = [];
    if (forgotten) fake.forget();
    const sent = writes(fake).length;
    const report = await runImport(source(EDITED), OPTIONS, deps);
    expect(report.failures).toEqual([]);
    expect(report.aborted).toBeNull();
    expect(report.issues).toEqual({ created: 0, skipped: 12, failed: 0 });
    expect(report.comments).toEqual({ created: 0, skipped: 12, failed: 0 });
    // The removed relation is the only write.
    expect(report.relations.created).toBe(1);
    expect(writes(fake)).toHaveLength(sent + 1);
  });

  // An issue moved to a team or private project the person is not in answers 404, as one that does not exist.
  const hide = (fake: FakeThrustq, title: string) => {
    fake.issues = fake.issues.filter((entry) => entry.title !== title);
  };

  it.each([
    ['while the API has the key', false, /^404 not_found/],
    ['after the API has forgotten the key', true, /^409 conflict: This id is already in use$/],
  ])('does not make again an issue the person can no longer see, %s', async (_, forgotten, message) => {
    const { fake, deps } = setup();
    await runImport(source([issue('ENG-1')]), OPTIONS, deps);
    hide(fake, 'Issue ENG-1');
    if (forgotten) fake.forget();
    const report = await runImport(source([issue('ENG-1')]), OPTIONS, deps);
    expect(report.issues).toEqual({ created: 0, skipped: 0, failed: 1 });
    expect(report.failures[0]?.message).toMatch(message);
    expect(fake.issues).toEqual([]);
  });

  const IMPORTED: PlannedIssue[] = [
    issue('ENG-1', { labels: [{ name: 'Bug', color: 'red' }], comments: [comment('c1'), comment('c2')] }),
    issue('ENG-2', { parentRef: 'ENG-1', relations: [{ type: 'blocks', ref: 'ENG-3' }] }),
    issue('ENG-3', { comments: [comment('c3')] }),
  ];
  // A run from before the workspace was in the keys: the same requests, their keys made of the source's scope alone.
  const earlierRun = (fake: FakeThrustq) => {
    const scoped = (scope: string) => idempotencyKey('trk-import', scope, 'x').slice(0, -1);
    const client = new ThrustqClient({
      baseUrl: 'http://localhost:3000',
      token: TOKEN,
      sleep: async () => {},
      fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        const key = headers.get('idempotency-key');
        if (key) headers.set('idempotency-key', key.replace(scoped(`${SCOPE}\n${fake.workspaceId}`), scoped(SCOPE)));
        return fake.fetch(input, { ...init, headers });
      },
    });
    return runImport(source(IMPORTED), OPTIONS, { client, mapping: MAPPING, out: () => {} });
  };
  const contents = (fake: FakeThrustq) => ({
    issues: fake.issues.map((entry) => entry.id),
    comments: commentsOf(fake).map((entry) => entry.id),
    labels: fake.labels.map((entry) => entry.name),
    attached: fake.issues.flatMap((entry) => entry.labels.map((label) => `${entry.id} ${label.name}`)),
    relations: fake.relations.map((entry) => entry.id),
  });

  it.each([
    ['as that run left it', (_: FakeThrustq) => {}],
    [
      'with its headers and first lines rewritten',
      (fake: FakeThrustq) => {
        for (const entry of fake.issues) entry.description = 'Rewritten';
        for (const entry of commentsOf(fake)) entry.body = 'Rewritten';
      },
    ],
  ])('adds nothing to what a run with the earlier keys made, %s', async (_, change) => {
    const { fake, deps } = setup();
    await earlierRun(fake);
    expect(writes(fake).map((request) => request.key)).toContain(idempotencyKey('trk-import', SCOPE, 'iENG-1'));
    const before = contents(fake);
    expect([before.issues.length, before.comments.length, before.relations.length]).toEqual([3, 3, 1]);
    change(fake);
    // The API has forgotten the keys (30 days), so nothing but the importer itself stands between it and a duplicate.
    fake.replays.clear();
    const sent = writes(fake).length;
    const report = await runImport(source(IMPORTED), OPTIONS, deps);
    expect(report.issues).toEqual({ created: 0, skipped: 3, failed: 0 });
    expect(report.comments).toEqual({ created: 0, skipped: 3, failed: 0 });
    expect(writes(fake)).toHaveLength(sent);
    expect(contents(fake)).toEqual(before);
  });

  // The exception of docs/guides/import-github.md: the earlier keys have no workspace, so a taken id of theirs does not
  // say whether the issue is hidden here or was made by a trial elsewhere, where this import has to make it.
  it('makes again an issue of a run with the earlier keys that the person can no longer see', async () => {
    const { fake, deps } = setup();
    await earlierRun(fake);
    hide(fake, 'Issue ENG-3');
    fake.forget();
    const report = await runImport(source(IMPORTED), OPTIONS, deps);
    expect(report.issues).toEqual({ created: 1, skipped: 2, failed: 0 });
  });

  it('imports into the workspace the person joined after a trial in another one', async () => {
    const trial = setup();
    await earlierRun(trial.fake);
    const { fake, deps } = setup(new FakeThrustq(trial.fake));
    const report = await runImport(source(IMPORTED), OPTIONS, deps);
    expect(report.failures).toEqual([]);
    expect(report.issues).toEqual({ created: 3, skipped: 0, failed: 0 });
    expect(report.comments).toEqual({ created: 3, skipped: 0, failed: 0 });

    // And a second run there makes nothing twice.
    for (const entry of commentsOf(fake)) entry.body = 'Rewritten';
    await runImport(source(IMPORTED), OPTIONS, deps);
    expect(commentsOf(fake)).toHaveLength(3);
  });

  it('names the workspace in the keys it keeps between runs, typed in capitals or not', async () => {
    const made = (fake: FakeThrustq) =>
      writes(fake)
        .filter((request) => /\/(issues|comments)$/.test(request.path))
        .map((request) => request.key);
    for (const typed of [null, 'AAAAAAAA-1111-4111-8111-111111111111']) {
      const { fake, deps } = setup();
      await runImport(source(), { ...OPTIONS, workspaceId: typed }, deps);
      expect(made(fake)).toEqual(
        ['iENG-1', 'iENG-2', 'cc1', 'cc2', 'iENG-3'].map((item) =>
          idempotencyKey('trk-import', `${SCOPE}\n${fake.workspaceId}`, item),
        ),
      );
    }
  });

  it('says which imported issues differ from the source, and does not update them', async () => {
    const { fake, lines, deps } = setup();
    await runImport(source(), OPTIONS, deps);
    const [first, second, third] = ISSUES as [PlannedIssue, PlannedIssue, PlannedIssue];
    // ENG-1 was closed and renamed at the source, ENG-2 got another body.
    const changed = [
      { ...first, status: 'done' as const, title: 'Renamed' },
      { ...second, description: `${second.description}, edited` },
      third,
    ];
    const sent = writes(fake).length;
    const report = await runImport(source(changed), OPTIONS, deps);
    expect(report.differing).toBe(2);
    expect(lines).toContain('skip     ENG-1 is API-1 (differs from Tracker: title, status)');
    expect(lines).toContain('skip     ENG-2 is API-2 (differs from Tracker: description)');
    expect(formatReport(report)).toContain(
      'Already imported, but different from Tracker: 2. A run does not update them; --verify lists the differences',
    );
    expect(writes(fake)).toHaveLength(sent);

    const verified = await runVerify(await prepare(source(changed), OPTIONS, deps), 20);
    expect(verified.mismatches.map((mismatch) => mismatch.problem)).toEqual([
      'title differs (API-1)',
      'status is todo, expected done (API-1)',
      'description differs (API-2)',
    ]);
    // The sample shows what is in Thrustq, not what the source has.
    expect(verified.sample.join('\n')).toContain('ENG-1 → API-1: todo');
  });

  it('makes the new sub-issue of an imported sub-issue top-level, in the same project', async () => {
    const { fake, lines, deps } = setup();
    const parent = issue('ENG-1', { projectKey: 'platform' });
    await runImport(source([parent, issue('ENG-2', { parentRef: 'ENG-1' })], []), OPTIONS, deps);
    // ENG-2 has a sub-issue now, so the source keeps that link and drops the one to ENG-1.
    const now = source([parent, issue('ENG-2'), issue('ENG-3', { parentRef: 'ENG-2' })], ['ENG-2']);
    const dry = await runImport(now, { ...OPTIONS, dryRun: true }, deps);
    expect(lines).toContain('would    ENG-3 todo (top-level: ENG-2 is a sub-issue in Thrustq)');
    expect(dry.subIssues).toBe(0);
    // The project of the parent in Thrustq; the source's plan has ENG-2 in none.
    expect(Object.fromEntries(dry.byProject)).toEqual({ API: 1 });

    const report = await runImport(now, OPTIONS, deps);
    expect(report.failures).toEqual([]);
    expect(report.issues).toEqual({ created: 1, skipped: 2, failed: 0 });
    expect(report.subIssues).toBe(0);
    expect(report.droppedLinks).toEqual(['ENG-2', 'ENG-3']);
    expect(fake.issues.find((entry) => entry.title === 'Issue ENG-3')).toMatchObject({
      parent: null,
      project: { name: 'API' },
    });
    const verified = await runVerify(await prepare(now, OPTIONS, deps), 20);
    expect(verified.mismatches.map((mismatch) => mismatch.issue)).toEqual(['ENG-2']);
  });

  it('makes it though an earlier version of the run had it refused as a sub-issue of a sub-issue', async () => {
    const { fake, deps } = setup();
    const parent = issue('ENG-1');
    await runImport(source([parent, issue('ENG-2', { parentRef: 'ENG-1' })], []), OPTIONS, deps);
    // What the API still answers under the key that version sent.
    fake.refusals.set(idempotencyKey('trk-import', `${SCOPE}\n${fake.workspaceId}`, 'iENG-3'), {
      status: 409,
      body: { code: 'conflict', message: "Can't make this a sub-issue" },
    });
    const now = source([parent, issue('ENG-2'), issue('ENG-3', { parentRef: 'ENG-2' })], ['ENG-2']);
    const report = await runImport(now, OPTIONS, deps);
    expect(report.failures).toEqual([]);
    expect(report.issues.created).toBe(1);

    // And it is found again by its id when its header was rewritten.
    const made = fake.issues.find((entry) => entry.title === 'Issue ENG-3');
    if (made) made.description = 'Rewritten';
    fake.forget();
    expect((await runImport(now, OPTIONS, deps)).issues).toEqual({ created: 0, skipped: 3, failed: 0 });
  });

  it.each([
    ['its link to the parent is gone', [issue('ENG-3')], 0],
    ['it has a sub-issue of its own', [issue('ENG-3'), issue('ENG-4', { parentRef: 'ENG-3' })], 1],
  ])('finds an issue it made top-level by its id, when %s in the source since', async (_, later, created) => {
    const { fake, deps } = setup();
    const first = [issue('ENG-1'), issue('ENG-2', { parentRef: 'ENG-1' })];
    await runImport(source(first, []), OPTIONS, deps);
    await runImport(source([...first, issue('ENG-3', { parentRef: 'ENG-2' })], []), OPTIONS, deps);
    const made = fake.issues.find((entry) => entry.title === 'Issue ENG-3');
    if (made) made.description = 'Rewritten';

    const report = await runImport(source([...first, ...later], []), OPTIONS, deps);
    expect(report.issues).toEqual({ created, skipped: 3, failed: 0 });
    expect(fake.issues.filter((entry) => entry.title === 'Issue ENG-3')).toHaveLength(1);
  });

  it('counts no dropped link for a sub-issue that has another parent in Thrustq', async () => {
    const { deps } = setup();
    const first = [issue('ENG-1'), issue('ENG-2'), issue('ENG-3', { parentRef: 'ENG-1' })];
    await runImport(source([...first, issue('ENG-4', { parentRef: 'ENG-2' })], []), OPTIONS, deps);
    // At the source, ENG-4 moved under ENG-3, which is a sub-issue in Thrustq.
    const report = await runImport(source([...first, issue('ENG-4', { parentRef: 'ENG-3' })], []), OPTIONS, deps);
    expect(report.issues).toEqual({ created: 0, skipped: 4, failed: 0 });
    expect(report.droppedLinks).toEqual([]);
  });

  const numbered = (from: number, to: number, patch: Partial<PlannedIssue> = {}) =>
    Array.from({ length: to - from + 1 }, (_, index) => issue(`ENG-${from + index}`, patch));
  const refuse = (fake: FakeThrustq, status: number, titles: readonly string[]) => {
    fake.failWhen = (method, path, body) =>
      method === 'POST' && path.endsWith('/issues') && titles.includes((body as { title: string }).title)
        ? new Response(JSON.stringify({ code: 'refused', message: 'No' }), { status })
        : null;
  };

  it('goes on past any number of sub-issues of an issue that could not be made', async () => {
    const { fake, deps } = setup();
    refuse(fake, 500, ['Issue ENG-1']);
    const issues = [issue('ENG-1'), ...numbered(2, 12, { parentRef: 'ENG-1' }), issue('ENG-13')];
    const report = await runImport(source(issues, []), OPTIONS, deps);
    expect(report.aborted).toBeNull();
    expect(report.issues).toEqual({ created: 1, skipped: 0, failed: 12 });
  });

  it.each([400, 404, 409, 422])('goes on past any number of issues the API refuses with %i', async (status) => {
    const { fake, deps } = setup();
    const issues = numbered(1, 13);
    refuse(
      fake,
      status,
      issues.slice(0, 12).map((entry) => entry.title),
    );
    const report = await runImport(source(issues, []), OPTIONS, deps);
    expect(report.aborted).toBeNull();
    expect(report.issues).toEqual({ created: 1, skipped: 0, failed: 12 });
  });

  it.each([408, 429])('stops at ten writes in a row that fail with %i', async (status) => {
    const { fake, deps } = setup();
    const issues = numbered(1, 12);
    refuse(
      fake,
      status,
      issues.map((entry) => entry.title),
    );
    const report = await runImport(source(issues, []), OPTIONS, deps);
    expect(report.issues.failed).toBe(10);
    expect(report.aborted).toMatch(/10 failures in a row/);
  });

  it('takes a title with spaces around it as the same, and names a priority that differs', async () => {
    const { lines, deps } = setup();
    const padded = issue('ENG-1', { title: '  Padded  ', priority: 'low' });
    await runImport(source([padded], []), OPTIONS, deps);
    const same = await runImport(source([padded], []), OPTIONS, deps);
    expect(same.differing).toBe(0);
    expect((await runVerify(await prepare(source([padded], []), OPTIONS, deps), 20)).mismatches).toEqual([]);

    const raised = await runImport(source([{ ...padded, priority: 'high' }], []), OPTIONS, deps);
    expect(raised.differing).toBe(1);
    expect(lines).toContain('skip     ENG-1 is COR-1 (differs from Tracker: priority)');
  });

  it('counts the labels an issue has in Thrustq in the verify sample, not those of the source', async () => {
    const { fake, deps } = setup();
    await runImport(source(), OPTIONS, deps);
    for (const entry of fake.issues) entry.labels = [];
    const verified = await runVerify(await prepare(source(), OPTIONS, deps), 20);
    expect(verified.sample.find((line) => line.startsWith('ENG-1 '))).toContain('0 labels');
  });

  it('counts as skipped what another run made in the meantime', async () => {
    const { fake, deps } = setup();
    // Both runs read the empty workspace before either writes, so one of them gets replayed answers.
    const [one, two] = await Promise.all(
      [1, 2].map(() => runImport(source([...ISSUES.map(unlabelled)]), OPTIONS, deps)),
    );
    expect(fake.issues).toHaveLength(3);
    expect(fake.issues.flatMap((entry) => entry.comments)).toHaveLength(2);
    expect((one?.issues.created ?? 0) + (two?.issues.created ?? 0)).toBe(3);
    expect((one?.issues.skipped ?? 0) + (two?.issues.skipped ?? 0)).toBe(3);
    expect((one?.comments.created ?? 0) + (two?.comments.created ?? 0)).toBe(2);
    expect((one?.comments.skipped ?? 0) + (two?.comments.skipped ?? 0)).toBe(2);
  });

  it('sends nothing into an archived project, so restoring it is enough', async () => {
    const { fake, deps } = setup();
    await runImport(source([issue('ENG-1')], []), OPTIONS, deps);
    // The imported issue was moved to a project that is archived since.
    const web = fake.projects.find((entry) => entry.id === 'p-web');
    const parent = fake.issues[0];
    if (!web || !parent) throw new Error('the fake has no such thing');
    parent.project = web;
    web.archived = true;
    const comments = Array.from({ length: 11 }, (_, index) => comment(`c${index + 1}`));
    const more = [issue('ENG-1', { comments }), issue('ENG-2', { parentRef: 'ENG-1' }), issue('ENG-3')];
    const sent = writes(fake).length;
    const report = await runImport(source(more, []), OPTIONS, deps);
    expect(report.aborted).toBeNull();
    expect(report.issues).toEqual({ created: 1, skipped: 1, failed: 1 });
    expect(report.comments).toEqual({ created: 0, skipped: 0, failed: 11 });
    expect(report.failures[0]?.message).toBe('not sent: the project "Web app" is archived');
    expect(writes(fake)).toHaveLength(sent + 1);

    web.archived = false;
    const restored = await runImport(source(more, []), OPTIONS, deps);
    expect(restored.failures).toEqual([]);
    expect(restored.issues.created).toBe(1);
    expect(restored.comments.created).toBe(11);
  });

  it('counts only the lost links of the issues within --limit', async () => {
    const { deps } = setup();
    const report = await runImport(source(), { ...OPTIONS, limit: 2 }, deps);
    expect(report.droppedLinks).toEqual([]);
  });

  it('checks the result against the plan, and lists what differs', async () => {
    const { fake, deps } = setup();
    await runImport(source(), OPTIONS, deps);
    const clean = await runVerify(await prepare(source(), OPTIONS, deps), 20);
    expect(clean).toMatchObject({ source: 'Tracker', checked: 3, mismatches: [] });
    expect(formatVerify(clean).join('\n')).toContain('Checked 3 issues against Tracker: all match');

    const changed = fake.issues.find((entry) => entry.title === 'Issue ENG-1');
    if (changed) {
      changed.status = 'done';
      changed.priority = 'low';
    }
    const result = await runVerify(await prepare(source(), OPTIONS, deps), 20);
    expect(result.mismatches.map((mismatch) => mismatch.issue)).toEqual(['ENG-1', 'ENG-1']);
    expect(result.mismatches.map((mismatch) => mismatch.problem).join('\n')).toMatch(
      /status is done, expected todo[\s\S]*priority is low, expected high/,
    );
    expect(result.sample.length).toBeGreaterThan(0);
  });
});

describe('an issue whose project the source cannot tell', () => {
  // ENG-4 cannot be read; ENG-5 and ENG-6 go where it is, ENG-7 is a sub-issue of ENG-5.
  const issues = [
    ...ISSUES,
    issue('ENG-5', { placeBy: ['ENG-4'] }),
    issue('ENG-6', { placeBy: ['ENG-5', 'ENG-4'] }),
    issue('ENG-7', { parentRef: 'ENG-5' }),
  ];
  const broken: ImportSource = { ...source(issues), unreadableRefs: new Set(['ENG-4']) };

  it('is not made while nothing in Thrustq says, and neither are its sub-issues', async () => {
    const { fake, deps } = setup();
    for (const options of [{ ...OPTIONS, dryRun: true }, OPTIONS]) {
      const report = await runImport(broken, options, deps);
      expect(report.leftOut.map((entry) => entry.ref)).toEqual(['ENG-5', 'ENG-6', 'ENG-7']);
      expect(report.leftOut[0]?.message).toContain('while ENG-4, above it, cannot be read');
      expect(report.failures).toEqual([]);
    }
    expect(fake.issues).toHaveLength(3);
    const verified = await runVerify(await prepare(broken, OPTIONS, deps), 5);
    expect(verified).toMatchObject({ checked: 3, mismatches: [] });
    expect(verified.leftOut).toHaveLength(3);
  });

  it('is made where the one above it is in Thrustq', async () => {
    const { fake, deps } = setup();
    const mapping: Mapping = { ...MAPPING, projects: { ...MAPPING.projects, Site: 'WEB' } };
    const mapped = { ...deps, mapping };
    const parent = issue('ENG-4', { projectKey: 'Site' });
    await runImport(source([...ISSUES, parent]), OPTIONS, mapped);
    const there = fake.issues.find((entry) => entry.title === 'Issue ENG-4');

    const report = await runImport(broken, OPTIONS, mapped);
    expect(report.leftOut).toEqual([]);
    expect(report.failures).toEqual([]);
    expect(report.issues.created).toBe(3);
    for (const title of ['Issue ENG-5', 'Issue ENG-6', 'Issue ENG-7']) {
      expect(fake.issues.find((entry) => entry.title === title)?.project.id).toBe(there?.project.id);
    }
    expect((await runVerify(await prepare(broken, OPTIONS, mapped), 5)).mismatches).toEqual([]);
  });
});

describe('a sub-issue whose parent could not be read', () => {
  const without = (ref: string, issues: readonly PlannedIssue[] = ISSUES): ImportSource => ({
    ...source(issues.filter((entry) => entry.ref !== ref)),
    unreadableRefs: new Set([ref]),
  });
  const leftOut = [{ ref: 'ENG-2', message: 'left out with its parent ENG-1' }];

  it('is not made while the parent is not in Thrustq, and a verify does not call that a difference', async () => {
    const { fake, deps } = setup();
    const dry = await runImport(without('ENG-1'), { ...OPTIONS, dryRun: true }, deps);
    expect(dry.leftOut).toEqual(leftOut);
    expect(dry.issues.created).toBe(1);

    const report = await runImport(without('ENG-1'), OPTIONS, deps);
    expect(report.leftOut).toEqual(leftOut);
    expect(report.failures).toEqual([]);
    expect(fake.issues.map((entry) => entry.title)).toEqual(['Issue ENG-3']);

    const verified = await runVerify(await prepare(without('ENG-1'), OPTIONS, deps), 5);
    expect(verified).toMatchObject({ checked: 1, mismatches: [], leftOut });
  });

  it('is completed when the parent is in Thrustq already, and made under it when it is new', async () => {
    const { fake, deps } = setup();
    await runImport(source(), OPTIONS, deps);
    const later = [
      ...ISSUES.map((entry) =>
        entry.ref === 'ENG-2' ? { ...entry, comments: [...entry.comments, comment('c3')] } : entry,
      ),
      issue('ENG-4', { parentRef: 'ENG-1' }),
    ];
    const report = await runImport(without('ENG-1', later), OPTIONS, deps);
    expect(report.leftOut).toEqual([]);
    expect(report.issues).toEqual({ created: 1, skipped: 2, failed: 0 });
    expect(report.comments).toEqual({ created: 1, skipped: 2, failed: 0 });

    const verified = await runVerify(await prepare(without('ENG-1', later), OPTIONS, deps), 5);
    expect(verified).toMatchObject({ checked: 3, mismatches: [], leftOut: [] });
    expect(fake.issues).toHaveLength(4);
  });

  it('keeps a new child of it in the child’s own mapped project, not the parent’s', async () => {
    const { fake, deps } = setup();
    const mapping: Mapping = { ...MAPPING, projects: { ...MAPPING.projects, Site: 'WEB' } };
    const own = { ...deps, mapping };
    await runImport(source(), OPTIONS, own);
    const later = [...ISSUES, issue('ENG-4', { parentRef: 'ENG-1', projectKey: 'site' })];

    const dry = await runImport(without('ENG-1', later), { ...OPTIONS, dryRun: true }, own);
    expect(dry.apart).toBe(1);

    const report = await runImport(without('ENG-1', later), OPTIONS, own);
    expect(report.apart).toBe(1);
    const made = fake.issues.find((entry) => entry.title === 'Issue ENG-4');
    expect(made).toMatchObject({ project: { name: 'Web app' }, parent: null });
  });
});

describe('an issue the API made under its spare id', () => {
  // Another person's issue holds the id the key of ENG-1 gives.
  const held = async () => {
    const context = setup();
    const { fake, deps } = context;
    await deps.client.post(
      `/api/workspaces/${fake.workspaceId}/issues`,
      { title: 'Theirs', description: 'No header', team_id: fake.teamId },
      'theirs',
    );
    const theirs = fake.issues[0];
    if (!theirs) throw new Error('not made');
    const key = idempotencyKey('trk-import', `${SCOPE}\n${fake.workspaceId}`, 'iENG-1');
    theirs.id = createdId('u1', key, 'issue');
    theirs.creator = { id: 'u2', name: 'Bo' };
    return context;
  };

  it('is taken as there by a run after the API forgot the key', async () => {
    const { fake, deps } = await held();
    expect((await runImport(source(), OPTIONS, deps)).issues).toEqual({ created: 3, skipped: 0, failed: 0 });
    fake.forget();

    const report = await runImport(source(), OPTIONS, deps);

    expect(report.failures).toEqual([]);
    expect(report.issues).toEqual({ created: 0, skipped: 3, failed: 0 });
    expect(fake.issues).toHaveLength(4);
  });
});

describe('an issue of an earlier run that is in another project', () => {
  const MAPPED: Mapping = { ...MAPPING, projects: { ...MAPPING.projects, Site: 'WEB' } };
  const moveToTriage = (fake: FakeThrustq, title: string) => {
    const found = fake.issues.find((entry) => entry.title === title);
    if (!found) throw new Error('not made');
    found.project = { id: 'p-triage', name: 'Triage', prefix: 'COR' };
    return found;
  };

  it('is named by a run and by verify, and left where it is', async () => {
    const { fake, lines, deps } = setup();
    const mapped = { ...deps, mapping: MAPPED };
    const issues = [...ISSUES, issue('ENG-4', { projectKey: 'Site' })];
    await runImport(source(issues), OPTIONS, mapped);
    const moved = moveToTriage(fake, 'Issue ENG-4');
    const sent = writes(fake).length;

    const report = await runImport(source(issues), OPTIONS, mapped);

    expect(report.differing).toBe(1);
    expect(lines).toContain(
      `warning: ENG-4 (${moved.key}): project is Triage, expected Web app: it is left there, move it by hand`,
    );
    expect(writes(fake)).toHaveLength(sent);
    const verified = await runVerify(await prepare(source(issues), OPTIONS, mapped), 5);
    expect(verified.mismatches.map((entry) => entry.problem)).toEqual([
      `project is Triage, expected Web app (${moved.key})`,
    ]);
  });

  it('says nothing about one that nothing places, as people move issues out of Triage', async () => {
    const { fake, deps } = setup();
    await runImport(source(), OPTIONS, deps);
    const found = fake.issues.find((entry) => entry.title === 'Issue ENG-3');
    if (!found) throw new Error('not made');
    found.project = { id: 'p-web', name: 'Web app', prefix: 'WEB' };

    expect((await runImport(source(), OPTIONS, deps)).differing).toBe(0);
    expect((await runVerify(await prepare(source(), OPTIONS, deps), 5)).mismatches).toEqual([]);
  });

  it('is named apart when what is above it cannot be read, and does not fail a check', async () => {
    const { fake, lines, deps } = setup();
    const issues = [...ISSUES, issue('ENG-5')];
    await runImport(source(issues), OPTIONS, deps);
    const later: ImportSource = {
      ...source([...ISSUES, issue('ENG-5', { placeBy: ['ENG-4'] })]),
      unreadableRefs: new Set(['ENG-4']),
    };
    const key = fake.issues.find((entry) => entry.title === 'Issue ENG-5')?.key;
    const problem =
      'project is Triage, and which one it should be cannot be told while ENG-4, above it, cannot be read';

    const report = await runImport(later, OPTIONS, deps);
    const verified = await runVerify(await prepare(later, OPTIONS, deps), 5);

    expect(report.differing).toBe(0);
    expect(lines).toContain(`warning: ENG-5 (${key}): ${problem}: it is left there, check that it belongs there`);
    expect(verified.mismatches).toEqual([]);
    expect(verified.untold.map((entry) => entry.problem)).toEqual([`${problem} (${key})`]);
    expect(formatVerify(verified)).toContain('Project not checked, and not counted as a mismatch (1):');
  });
});

describe('an issue that goes with one above it without being its sub-issue', () => {
  // ENG-3 goes where ENG-2 goes, and is not a Thrustq sub-issue of it.
  const first = [issue('ENG-2', { projectKey: 'Platform' })];
  const later = [...first, issue('ENG-3', { projectKey: 'Platform', follows: ['ENG-2'] })];
  const move = (fake: FakeThrustq, title: string, project: { id: string; name: string; prefix: string }) => {
    const found = fake.issues.find((entry) => entry.title === title);
    if (!found) throw new Error('not made');
    found.project = project;
  };
  const projectOf = (fake: FakeThrustq, title: string) =>
    fake.issues.find((entry) => entry.title === title)?.project.name;

  it('is made where that one is now, which a later run and verify accept', async () => {
    const { fake, deps } = setup();
    await runImport(source(first), OPTIONS, deps);
    move(fake, 'Issue ENG-2', { id: 'p-web', name: 'Web app', prefix: 'WEB' });

    await runImport(source(later), OPTIONS, deps);

    expect(projectOf(fake, 'Issue ENG-3')).toBe('Web app');
    const again = await runImport(source(later), OPTIONS, deps);
    // ENG-2 itself was moved by hand, and that is said; ENG-3 is where it should be.
    expect(again.differing).toBe(1);
    const verified = await runVerify(await prepare(source(later), OPTIONS, deps), 5);
    expect(verified.mismatches.map((entry) => entry.issue)).toEqual(['ENG-2']);
  });

  it('keeps to the mapping when that one is in an archived project', async () => {
    const { fake, deps } = setup();
    await runImport(source(first), OPTIONS, deps);
    const web = fake.projects.find((entry) => entry.id === 'p-web');
    if (!web) throw new Error('no project');
    web.archived = true;
    move(fake, 'Issue ENG-2', { id: 'p-web', name: 'Web app', prefix: 'WEB' });

    const report = await runImport(source(later), OPTIONS, deps);

    expect(report.failures).toEqual([]);
    expect(projectOf(fake, 'Issue ENG-3')).toBe('API');
  });

  it('keeps to the mapping when that one is in Triage', async () => {
    const { fake, deps } = setup();
    await runImport(source(first), OPTIONS, deps);
    move(fake, 'Issue ENG-2', { id: 'p-triage', name: 'Triage', prefix: 'COR' });

    await runImport(source(later), OPTIONS, deps);

    expect(projectOf(fake, 'Issue ENG-3')).toBe('API');
  });
});

describe('team statuses, estimates and comment threads', () => {
  const named = [
    issue('ENG-1', { statusName: 'To Do', status: 'todo', estimate: 3 }),
    issue('ENG-2', { statusName: 'Code review', status: 'in_review', estimate: 4 }),
    issue('ENG-3', { statusName: 'code  review', status: 'in_review' }),
    // The name is taken by a status of another category.
    issue('ENG-4', { statusName: 'Done', status: 'canceled' }),
    // A status of another open category takes the issue with it.
    issue('ENG-5', { statusName: 'In review', status: 'in_progress' }),
  ];

  it('matches a status by name, makes the one that is missing, and sets an estimate the scale has', async () => {
    const { fake, deps } = setup();
    fake.estimateScale = 'fibonacci';
    const report = await runImport(source(named, []), OPTIONS, deps);

    expect(report.failures).toEqual([]);
    const made = fake.teamStatuses.find((status) => status.name === 'Code review');
    expect(fake.issues.map((entry) => [entry.status_id, entry.status, entry.estimate])).toEqual([
      ['status-todo', 'todo', 3],
      [made?.id, 'in_review', undefined],
      [made?.id, 'in_review', undefined],
      [undefined, 'canceled', undefined],
      ['status-in_review', 'in_review', undefined],
    ]);
    expect(report.statuses).toEqual({ made: 1, notMade: 0 });
    expect(report.estimates).toEqual({ set: 1, left: 1 });
    expect(formatReport(report)).toContain(
      "Estimates of new issues: 1 set, 1 in the header only (not on the team's scale)",
    );
    expect((await runVerify(await prepare(source(named, []), OPTIONS, deps), 20)).mismatches).toEqual([]);
  });

  it('makes the missing status for an admin', async () => {
    const { fake, deps } = setup();
    fake.role = 'admin';
    const report = await runImport(source(named, []), OPTIONS, deps);

    expect(report.statuses).toEqual({ made: 1, notMade: 0 });
    expect(fake.teamStatuses.map((status) => status.name)).toContain('Code review');
  });

  it('makes no Triage or Duplicate status, whatever the source calls its own', async () => {
    const { fake, deps } = setup();
    const own = [
      issue('ENG-1', { statusName: 'Inbox', status: 'triage' }),
      issue('ENG-2', { statusName: 'Copy', status: 'duplicate' }),
    ];
    const report = await runImport(source(own, []), OPTIONS, deps);

    expect(report.failures).toEqual([]);
    expect(report.statuses).toEqual({ made: 0, notMade: 0 });
    expect(fake.issues.map((entry) => [entry.status, entry.status_id])).toEqual([
      ['triage', undefined],
      ['duplicate', undefined],
    ]);
  });

  it('leaves the category for a member, who cannot make a status', async () => {
    const { fake, deps } = setup();
    fake.role = 'member';
    const report = await runImport(source(named, []), OPTIONS, deps);

    expect(report.failures).toEqual([]);
    expect(fake.requests.some((request) => request.method === 'POST' && request.path.endsWith('/statuses'))).toBe(
      false,
    );
    expect(fake.issues[1]).toMatchObject({ status: 'in_review' });
    expect(fake.issues[1]?.status_id).toBeUndefined();
    expect(report.statuses).toEqual({
      made: 0,
      notMade: 1,
      why: "only the workspace's owner or an admin can make one",
    });
  });

  it('leaves an issue for a later run when its status could not be asked for', async () => {
    const { fake, deps } = setup();
    // As a run alongside: the name is taken by the time it is asked for.
    fake.teamStatuses.push = () => {
      throw new Error('unreachable');
    };
    const first = await runImport(source(named, []), OPTIONS, deps);
    expect(first.failures.length).toBeGreaterThan(0);
    expect(fake.issues.map((entry) => entry.title)).not.toContain('Issue ENG-2');
    delete (fake.teamStatuses as { push?: unknown }).push;

    const again = await runImport(source(named, []), OPTIONS, deps);
    expect(again.failures).toEqual([]);
    expect(fake.issues.find((entry) => entry.title === 'Issue ENG-2')?.status_id).toBeDefined();
  });

  it('writes nothing in a dry run', async () => {
    const { fake, deps } = setup();
    const report = await runImport(source(named, []), { ...OPTIONS, dryRun: true }, deps);
    expect(report.statuses).toEqual({ made: 1, notMade: 0 });
    expect(fake.requests.filter((request) => request.method === 'POST')).toEqual([]);
  });

  it('keeps replies in their thread, also a reply added after an earlier run', async () => {
    const { fake, deps } = setup();
    const reply = (id: string, parentId: string) => ({ ...comment(id), parentId });
    const first = issue('ENG-1', { comments: [comment('c1'), reply('c2', 'c1')] });
    await runImport(source([first], []), OPTIONS, deps);
    const more = issue('ENG-1', {
      comments: [...first.comments, reply('c3', 'c1'), reply('c4', 'gone'), comment('c5')],
    });
    const report = await runImport(source([more], []), OPTIONS, deps);

    expect(report.failures).toEqual([]);
    const made = fake.issues[0]?.comments ?? [];
    const root = made[0]?.id;
    expect(made.map((entry) => entry.parent_id)).toEqual([null, root, root, null, null]);
  });
});
