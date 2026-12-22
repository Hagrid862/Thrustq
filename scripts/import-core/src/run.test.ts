import { describe, expect, it } from 'vitest';
import { idempotencyKey, ThrustqClient } from './client.ts';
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

function source(issues: readonly PlannedIssue[] = ISSUES, droppedLinks: readonly string[] = ['ENG-9']): ImportSource {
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

function setup(fake = new FakeThrustq()) {
  const lines: string[] = [];
  const client = new ThrustqClient({
    baseUrl: 'http://localhost:3000',
    token: TOKEN,
    fetch: fake.fetch,
    sleep: async () => {},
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
      method === 'POST' && path.endsWith('/issues')
        ? new Response(JSON.stringify({ code: 'validation_failed', message: 'No' }), { status: 400 })
        : null;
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
    refuseThoseOfTheFirst(fake, 400);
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

  it('takes what an earlier run made under a key as there, when it is not recognised and the source changed', async () => {
    const { fake, lines, deps } = setup();
    await runImport(source(), OPTIONS, deps);
    // Someone rewrote every description in Thrustq, so no header says where an issue came from.
    for (const entry of fake.issues) entry.description = 'Tracker: rewritten';
    const again = await runImport(source(renamed(ISSUES)), OPTIONS, deps);
    expect(again.failures).toEqual([]);
    expect(again.issues).toEqual({ created: 0, skipped: 3, failed: 0 });
    expect(again.comments).toEqual({ created: 0, skipped: 2, failed: 0 });
    expect(lines).toContain('skip     ENG-2 is API-2');
    expect(fake.issues).toHaveLength(3);
    expect(fake.issues.flatMap((entry) => entry.comments)).toHaveLength(2);
  });

  it('does not make a comment twice, nor count it as made, when the source changed its first line', async () => {
    const { fake, deps } = setup();
    await runImport(source(), OPTIONS, deps);
    const again = await runImport(source(renamed(ISSUES)), OPTIONS, deps);
    expect(again.failures).toEqual([]);
    expect(again.comments).toEqual({ created: 0, skipped: 2, failed: 0 });
    expect(fake.issues.flatMap((entry) => entry.comments)).toHaveLength(2);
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
  });

  it('still stops after ten comment failures in a row that are not refusals of the data', async () => {
    const { fake, deps } = setup();
    fake.failWhen = (method, path) =>
      method === 'POST' && path.endsWith('/comments')
        ? new Response(JSON.stringify({ code: 'validation_failed', message: 'No' }), { status: 400 })
        : null;
    const report = await runImport(source(TALKATIVE), OPTIONS, deps);
    expect(report.aborted).toMatch(/10 failures in a row/);
    expect(report.comments).toMatchObject({ created: 0, failed: 10 });
  });

  it('posts no comment twice when a run can no longer tell that it made it', async () => {
    const { fake, deps } = setup();
    await runImport(source(), OPTIONS, deps);
    // Someone rewrote the first line, which is what a run looks for. Only the key, the same in every run, is left.
    for (const entry of commentsOf(fake)) entry.body = 'Rewritten';
    await runImport(source(), OPTIONS, deps);
    await runImport(source(), OPTIONS, deps);
    expect(commentsOf(fake)).toHaveLength(2);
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
});
