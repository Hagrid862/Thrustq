import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  apiErrorSchema,
  type MutationEnvelope,
  type MutationResultEntry,
  pullResponseSchema,
  pushResponseSchema,
  SYNC_PROTOCOL_VERSION,
  SYNC_USER_HEADER,
} from '@thrustq/shared';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_USER_HEADER } from '../actor/actor-resolver.js';
import { configureApp } from '../app.js';
import { AppModule } from '../app.module.js';
import { CONFIG, loadConfig } from '../config/config.js';
import type { Db } from '../database/database.js';
import { user, workspace } from '../database/schema.js';
import { hasTestDatabase, setupTestDatabase } from '../test/database.js';
import { createRandom, type Random } from '../test/random.js';
import { buildWorkspace, type Cast, type Planned, planAway, planMutation } from '../test/sync-plan.js';
import {
  type ChangesResponse,
  checkActivity,
  checkPullResponse,
  checkRules,
  currentMembership,
  diffCopies,
  expectedCopy,
  fingerprint,
  LocalCopy,
  NumberLedger,
  readWorld,
  type World,
} from '../test/sync-world.js';
import { mutationHandlers } from './handlers/index.js';

// Property-based tests of the sync endpoints (ADR 0002, Testing; issue #208). Each seed is one run: a random
// workspace, then a few dozen random steps by several people, in a random order: pushes of every kind of mutation
// (issue edits, moves, comments, labels, saved views, access and membership changes, and hostile ones that name
// another workspace or are malformed), bursts of pushes at the same time, pulls by every person's local copy, first
// syncs, bad cursors, replays of pushes already sent, and an issue that leaves a person's sight, loses rows there and
// comes back (#577). After every step the checks of `test/sync-world.ts` run
// against the whole database:
//
//   1. no pulled row is outside the puller's visible projects;
//   2. after a pull and purge the local copy equals "server state ∩ visible" (incremental and from scratch);
//   3. replaying a push answers the same and changes nothing;
//   4. issue numbers are unique per project and never reused;
//   5. every change has an Activity entry written by the person who made it;
//
// plus the rules that span tables (an owner is left, an assignee sees the project, ...), that a push which applied
// nothing wrote nothing, and that the change log moves exactly when rows do. A run is replayed from its seed alone, with
// the same plans in the same order. The one thing a seed cannot fix is how a "burst" (several people pushing at the
// same moment) is interleaved: which of two conflicting pushes wins can change the plans that follow. If a failure does
// not come back, replay it with SYNC_PROPERTY_SEQUENTIAL=1, which sends a burst's pushes one after the other, then
// without it to look for a race:
//
//   SYNC_PROPERTY_SEED=7 pnpm --filter @thrustq/api test src/sync/sync-properties.spec.ts
//
// SYNC_PROPERTY_RUNS (default 16: seeds 1 to 16) and SYNC_PROPERTY_STEPS (default 170) turn the knobs up for a longer
// local search; CI runs the defaults, so its seeds are fixed. SYNC_PROPERTY_TRACE=1 prints every step of every run.

const DEFAULT_STEPS = 170;
const RUNS = Number(process.env.SYNC_PROPERTY_RUNS ?? 16);
const STEPS = Number(process.env.SYNC_PROPERTY_STEPS ?? DEFAULT_STEPS);
const only = process.env.SYNC_PROPERTY_SEED;
const seeds = only
  ? only.split(',').map((seed) => Number(seed.trim()))
  : Array.from({ length: RUNS }, (_, index) => index + 1);

/** Sends the pushes of a burst one after the other: the same plans, a deterministic run, to replay a failure exactly. */
const SEQUENTIAL = process.env.SYNC_PROPERTY_SEQUENTIAL !== undefined;

const PUSH = '/api/sync/push';
const PULL = '/api/sync/pull';

/** What the runs did, to check afterwards that they exercised what they claim to. */
const tally = new Map<string, number>();
const count = (key: string, by = 1) => tally.set(key, (tally.get(key) ?? 0) + by);

interface SentPush {
  readonly userId: string;
  readonly body: Record<string, unknown>;
  readonly results: MutationResultEntry[];
}

/** A push as planned and as sent. */
interface Outgoing {
  readonly userId: string;
  readonly planned: readonly Planned[];
  readonly mutations: readonly MutationEnvelope[];
  readonly body: Record<string, unknown>;
  readonly sentTwice: boolean;
}

/** A broken invariant: the message says which and how. */
class Violation extends Error {}

function expectNone(what: string, problems: readonly string[]): void {
  if (problems.length > 0) throw new Violation(`${what}:\n  - ${problems.join('\n  - ')}`);
}

const describeResult = (result: MutationResultEntry | undefined) =>
  !result ? 'no result' : result.status === 'applied' ? 'applied' : `${result.status}:${result.code}`;

class Run {
  private readonly rng: Random;
  private readonly trace: string[] = [];
  private cast!: Cast;
  private world!: World;
  private readonly ledger = new NumberLedger();
  private readonly copies = new Map<string, LocalCopy>();
  private readonly devices = new Map<string, string[]>();
  private readonly sent: SentPush[] = [];

  constructor(
    private readonly app: INestApplication,
    private readonly db: Db,
    private readonly seed: number,
    private readonly steps: number,
  ) {
    this.rng = createRandom(seed);
  }

  async execute(): Promise<void> {
    try {
      await this.db.execute(sql`truncate table ${workspace}, ${user} cascade`);
      this.cast = await buildWorkspace(this.db, this.rng);
      this.world = await this.read();
      expectNone('the starting workspace', [
        ...this.ledger.check(this.world),
        ...checkRules(this.world, this.cast.workspaceId),
      ]);
      for (let step = 1; step <= this.steps; step++) {
        const kind = this.rng.weighted([
          [58, 'push'],
          [5, 'burst'],
          [22, 'pull'],
          [6, 'replay'],
          [5, 'first sync'],
          [4, 'bad cursor'],
          [4, 'out and back'],
        ] as const);
        if (kind === 'push') await this.push();
        else if (kind === 'burst') await this.burst();
        else if (kind === 'pull') await this.pull(this.rng.pick(this.everyone()));
        else if (kind === 'replay') await this.replay();
        else if (kind === 'first sync') await this.firstSync(this.rng.pick(this.everyone()));
        else if (kind === 'out and back') await this.outAndBack();
        else await this.badCursor(this.rng.pick(this.everyone()));
      }
      await this.finish();
      if (process.env.SYNC_PROPERTY_TRACE) console.log(`seed ${this.seed}\n${this.trace.join('\n')}`);
    } catch (error) {
      throw this.explain(error);
    }
  }

  // --- Helpers ---

  private read(): Promise<World> {
    return readWorld(this.db, this.cast.workspaceId);
  }

  /** Everyone who is or was in the workspace. */
  private everyone(): string[] {
    const { workspaceId } = this.cast;
    return [
      ...new Set(
        this.world.rows.workspace_member.filter((row) => row.workspace_id === workspaceId).map((row) => row.user_id),
      ),
    ];
  }

  private note(line: string): void {
    this.trace.push(`${String(this.trace.length + 1).padStart(3)}  ${line}`);
  }

  /** `owner0`, `member3(removed)`: the role and the position in the workspace's list of people. */
  private who(userId: string): string {
    const member = this.world.rows.workspace_member.find((row) => row.user_id === userId);
    return `${member?.role ?? 'outsider'}${this.everyone().indexOf(userId)}${member?.removed_at ? '(removed)' : ''}`;
  }

  private post(path: string, userId: string, body: unknown) {
    return request(this.app.getHttpServer())
      .post(path)
      .set(TEST_USER_HEADER, userId)
      .set(SYNC_USER_HEADER, userId)
      .send(body as object);
  }

  // --- Pushes ---

  /** A push of one planned mutation, or of a few by the same person, now and then with one of them sent twice. */
  private outgoing(pinned?: string): Outgoing | null {
    const { rng, cast } = this;
    const first = planMutation(rng, this.world, cast.workspaceId, cast.decoy, pinned);
    if (!first) return null;
    const planned = [first];
    if (rng.chance(0.25)) {
      for (let more = rng.between(1, 3); more > 0; more--) {
        const next = planMutation(rng, this.world, cast.workspaceId, cast.decoy, first.userId);
        if (next) planned.push(next);
      }
    }
    const mutations: MutationEnvelope[] = planned.map((made) => ({
      mutation_id: rng.uuid7(),
      name: made.name,
      args: made.args,
    }));
    const sentTwice = rng.chance(0.1) && mutations.length > 1;
    if (sentTwice) mutations.push({ ...(rng.pick(mutations.slice(0, -1)) as MutationEnvelope) });
    const body = this.body(first.userId, mutations);
    return { userId: first.userId, planned, mutations, body, sentTwice };
  }

  /** The request of a push from one of the person's devices. */
  private body(userId: string, mutations: readonly MutationEnvelope[]): Record<string, unknown> {
    // A person has a couple of devices, each with its own client id.
    const devices = this.devices.get(userId) ?? [this.rng.uuid7(), this.rng.uuid7()];
    this.devices.set(userId, devices);
    return {
      protocol_version: SYNC_PROTOCOL_VERSION,
      workspace_id: this.cast.workspaceId,
      client_id: this.rng.pick(devices),
      mutations,
    };
  }

  /** Sends it and parses the answer: the results, each one in its place. */
  private async send(out: Outgoing): Promise<MutationResultEntry[]> {
    const response = await this.post(PUSH, out.userId, out.body);
    expect(response.status, `push answered ${response.status}: ${JSON.stringify(response.body).slice(0, 300)}`).toBe(
      200,
    );
    const parsed = pushResponseSchema.parse(response.body);
    if (parsed.type !== 'results') throw new Violation(`a push answered ${parsed.type}`);
    this.sent.push({ userId: out.userId, body: out.body, results: parsed.results });
    for (const [index, result] of parsed.results.entries()) {
      count(`${out.mutations[index]?.name} ${describeResult(result)}`);
    }
    return parsed.results;
  }

  private label(out: Outgoing, results: readonly MutationResultEntry[]): string {
    const names = out.mutations.map((mutation, index) => `${mutation.name}→${describeResult(results[index])}`);
    return `${this.who(out.userId)}: ${names.join(', ')}${out.sentTwice ? ' (the last sent twice)' : ''}`;
  }

  private async push(): Promise<void> {
    const out = this.outgoing();
    if (!out) return this.note('push: nothing to plan');
    await this.perform(out);
  }

  /** Sends one push and checks what it did. */
  private async perform(out: Outgoing): Promise<void> {
    const before = this.world;
    const results = await this.send(out);
    this.note(`push by ${this.label(out, results)}`);
    const after = await this.read();
    this.world = after;
    expectNone('the push answers', this.answerProblems(out, results, after));
    this.checkWorld(before, after, [out.userId]);
  }

  /**
   * A person pulls, an issue they hold goes out of their sight and loses rows there, it comes back and they pull again.
   * Mostly without a pull in between, so the next one sees the whole way out and back.
   */
  private async outAndBack(): Promise<void> {
    const away = planAway(this.rng, this.world, this.cast.workspaceId, this.cast.decoy);
    if (!away) return this.note('out and back: nothing to plan');
    const act = (planned: Planned) => {
      const mutations = [{ mutation_id: this.rng.uuid7(), name: planned.name, args: planned.args }];
      const body = this.body(planned.userId, mutations);
      return this.perform({ userId: planned.userId, planned: [planned], mutations, body, sentTwice: false });
    };
    for (const planned of away.setUp) await act(planned);
    await this.pull(away.viewer);
    await act(away.leave);
    for (const planned of away.strip) await act(planned);
    if (this.rng.chance(0.2)) await this.pull(away.viewer);
    await act(away.back);
    await this.pull(away.viewer);
    count('out and back');
  }

  /** Several people push at the same time. The same checks, but their Activity can't be told apart. */
  private async burst(): Promise<void> {
    const outs: Outgoing[] = [];
    for (let n = this.rng.between(2, 3); n > 0; n--) {
      const taken = outs.map((out) => out.userId);
      const free = this.world.rows.workspace_member
        .filter(
          (row) =>
            row.workspace_id === this.cast.workspaceId && row.removed_at === null && !taken.includes(row.user_id),
        )
        .map((row) => row.user_id);
      const pinned = this.rng.maybePick(free);
      const out = pinned && this.outgoing(pinned);
      if (out) outs.push(out);
    }
    if (outs.length < 2) return this.note('burst: not enough people to plan');
    const before = this.world;
    const answers: MutationResultEntry[][] = [];
    if (SEQUENTIAL) for (const out of outs) answers.push(await this.send(out));
    else answers.push(...(await Promise.all(outs.map((out) => this.send(out)))));
    this.note(`burst: ${outs.map((out, index) => this.label(out, answers[index] ?? [])).join(' | ')}`);
    count('burst');
    const after = await this.read();
    this.world = after;
    const problems = outs.flatMap((out, index) => this.answerProblems(out, answers[index] ?? [], after));
    expectNone('the pushes of a burst answer', problems);
    this.checkWorld(
      before,
      after,
      outs.map((out) => out.userId),
    );
  }

  /** The answer of one push: one result per mutation in order, never `error`, hostile mutations rejected, numbers backed by aliases. */
  private answerProblems(out: Outgoing, results: readonly MutationResultEntry[], after: World): string[] {
    const problems: string[] = [];
    if (results.length !== out.mutations.length) {
      problems.push(`${out.mutations.length} mutations sent, ${results.length} results`);
    }
    results.forEach((result, index) => {
      const mutation = out.mutations[index];
      if (!mutation) return;
      if (result.mutation_id !== mutation.mutation_id) problems.push(`result ${index} is for another mutation`);
      if (result.status === 'error') {
        problems.push(`${mutation.name} answered an error result (${result.code}): ${result.message}`);
      }
      if (out.planned[index]?.mustReject && result.status === 'applied') {
        problems.push(
          `${mutation.name} ${JSON.stringify(mutation.args)} names another workspace's rows or is malformed, and was applied`,
        );
      }
      const first = results.findIndex((other) => other.mutation_id === result.mutation_id);
      if (first !== index && JSON.stringify(results[first]) !== JSON.stringify(result)) {
        problems.push(`mutation ${result.mutation_id} sent twice in a push answered differently`);
      }
      if (result.status === 'applied' && (mutation.name === 'issue.create' || mutation.name === 'issue.move')) {
        const args = mutation.args as { id?: string; issue_id?: string; project_id: string };
        const issueId = mutation.name === 'issue.create' ? args.id : args.issue_id;
        const { number } = result.result as { number: number };
        const hasAlias = after.rows.issue_alias.some(
          (alias) => alias.issue_id === issueId && alias.project_id === args.project_id && alias.number === number,
        );
        if (!hasAlias) {
          problems.push(
            `${mutation.name} answered number ${number}, but there is no alias ${args.project_id}#${number} for ${issueId}`,
          );
        }
      }
    });
    return problems;
  }

  /** What must hold after any push: nothing written for nothing, the log moves with the rows, invariants 4 and 5, the rules. */
  private checkWorld(before: World, after: World, pushers: readonly string[]): void {
    const rowsChanged = fingerprint(before, false) !== fingerprint(after, false);
    if (after.lastSeq < before.lastSeq) throw new Violation('the change log went backwards');
    if (rowsChanged !== after.lastSeq > before.lastSeq) {
      throw new Violation(
        `rows ${rowsChanged ? 'changed' : 'did not change'}, but the change log went from ${before.lastSeq} to ${after.lastSeq}`,
      );
    }
    expectNone('after a push', [
      ...checkActivity(before, after, pushers).map((problem) => `Activity (5): ${problem}`),
      ...this.ledger.check(after).map((problem) => `numbers (4): ${problem}`),
      ...checkRules(after, this.cast.workspaceId),
    ]);
  }

  /** Sends a push that was sent before, exactly as it was (invariant 3). */
  private async replay(): Promise<void> {
    const sent = this.rng.maybePick(this.sent);
    if (!sent) return this.note('replay: nothing sent yet');
    const before = this.world;
    const response = await this.post(PUSH, sent.userId, sent.body);
    this.note(`replay by ${this.who(sent.userId)}: ${response.status}`);
    if (!currentMembership(before, this.cast.workspaceId, sent.userId)) {
      expect(response.status, 'a replay by someone who is no longer a member').toBe(404);
    } else {
      expect(response.status, JSON.stringify(response.body).slice(0, 300)).toBe(200);
      const parsed = pushResponseSchema.parse(response.body);
      if (parsed.type !== 'results') throw new Violation(`a replay answered ${parsed.type}`);
      expect(parsed.results, 'invariant 3: a replayed push answers the stored results').toEqual(sent.results);
    }
    const after = await this.read();
    if (fingerprint(before) !== fingerprint(after)) {
      throw new Violation('invariant 3: replaying a push changed the database or the change log');
    }
    count('replay');
  }

  // --- Pulls ---

  private async pull(userId: string): Promise<void> {
    const copy = this.copies.get(userId) ?? new LocalCopy();
    this.copies.set(userId, copy);
    // Now and then the device holds an id it should not: a project that never existed, one of another workspace.
    const strays = this.rng.chance(0.08)
      ? { teams: [this.cast.decoy.teamId], projects: [this.cast.decoy.projectId, this.rng.uuid7()] }
      : undefined;
    await this.pullInto(userId, copy, 'pull', strays);
  }

  /** A device with nothing: the first sync. It must end with exactly what the long-running one has. */
  private async firstSync(userId: string): Promise<void> {
    await this.pullInto(userId, new LocalCopy(), 'first sync');
  }

  private async pullInto(
    userId: string,
    copy: LocalCopy,
    what: string,
    strays?: { teams: string[]; projects: string[] },
  ): Promise<void> {
    const { cast, world } = this;
    const body = copy.request(cast.workspaceId, strays);
    const response = await this.post(PULL, userId, body);
    const who = `${what} by ${this.who(userId)}`;
    if (!currentMembership(world, cast.workspaceId, userId)) {
      this.note(`${who}: ${response.status}`);
      expect(response.status, `${who}: not a member`).toBe(404);
      expect(apiErrorSchema.parse(response.body).code).toBe('not_found');
      copy.clear();
      count('pull by a person who left');
      return;
    }
    expect(response.status, `${who}: ${JSON.stringify(response.body).slice(0, 300)}`).toBe(200);
    const parsed = pullResponseSchema.parse(response.body);
    // A guest's copy is rebuilt when who they may know of could have changed (docs/architecture/permissions.md).
    const guest = currentMembership(world, cast.workspaceId, userId)?.role === 'guest';
    if (parsed.type === 'reset' && guest && body.cursor !== null) {
      this.note(`${who}: reset (guest)`);
      count('guest reset');
      copy.clear();
      return this.pullInto(userId, copy, `${what} after a reset`);
    }
    if (parsed.type !== 'changes') throw new Violation(`${who} answered ${parsed.type} (${JSON.stringify(parsed)})`);
    this.note(
      `${who}: ${parsed.changes.length} changes, purge ${parsed.purge.projects.length}p/${parsed.purge.teams.length}t, bootstrap ${parsed.bootstrap.projects.length}p/${parsed.bootstrap.teams.length}t${strays ? ', with stray ids' : ''}`,
    );
    count('pull purge.projects', parsed.purge.projects.length);
    count('pull purge.teams', parsed.purge.teams.length);
    if (body.cursor !== null) {
      count('pull after the first sync');
      count('pull bootstrap.projects after the first sync', parsed.bootstrap.projects.length);
      count('pull incremental changes', parsed.changes.length);
    }
    expectNone(
      `${who}, invariant 1 and the shape of the answer`,
      checkPullResponse(world, cast.workspaceId, userId, body, parsed as ChangesResponse),
    );
    copy.apply(parsed as ChangesResponse);
    expectNone(
      `${who}, invariant 2: the local copy must equal the server state the person can see`,
      diffCopies(expectedCopy(world, cast.workspaceId, userId), copy.rows),
    );
  }

  /** A cursor the server did not make: it answers `reset` with no rows, and the first sync that follows is right. */
  private async badCursor(userId: string): Promise<void> {
    const { cast, world, rng } = this;
    if (!currentMembership(world, cast.workspaceId, userId)) return this.note(`bad cursor: ${this.who(userId)} left`);
    const [cursor, reason] = rng.pick([
      [String(world.lastSeq + rng.between(1, 5)), 'cursor_ahead'],
      ['not-a-cursor', 'cursor_invalid'],
      ['-1', 'cursor_invalid'],
      [`0${world.lastSeq}`, 'cursor_invalid'],
    ] as const);
    const response = await this.post(PULL, userId, {
      protocol_version: SYNC_PROTOCOL_VERSION,
      workspace_id: cast.workspaceId,
      cursor,
      held: { teams: [], projects: [] },
    });
    this.note(`bad cursor ${JSON.stringify(cursor)} by ${this.who(userId)}: ${response.status}`);
    expect(response.status, JSON.stringify(response.body).slice(0, 300)).toBe(200);
    expect(response.body, 'a reset carries no rows').toEqual({ type: 'reset', reason });
    count('reset');
    this.copies.delete(userId);
    await this.pull(userId);
  }

  // --- The end ---

  /** Everyone pulls, from their own copy and from scratch; a few more replays; people outside the workspace try. */
  private async finish(): Promise<void> {
    this.note('--- the end: everyone pulls ---');
    for (const userId of this.everyone()) {
      await this.pull(userId);
      await this.firstSync(userId);
    }
    for (let i = 0; i < 4; i++) await this.replay();
    const { decoy, workspaceId } = this.cast;
    const answers = await Promise.all([
      this.post(PULL, decoy.ownerId, {
        protocol_version: 1,
        workspace_id: workspaceId,
        cursor: null,
        held: { teams: [], projects: [] },
      }),
      this.post(PUSH, decoy.ownerId, {
        protocol_version: 1,
        workspace_id: workspaceId,
        client_id: this.rng.uuid7(),
        mutations: [
          {
            mutation_id: this.rng.uuid7(),
            name: 'label.create',
            args: { id: this.rng.uuid7(), name: 'intruder', color: 'red' },
          },
        ],
      }),
    ]);
    for (const response of answers) {
      expect(response.status, 'a person of another workspace must get nothing').toBe(404);
    }
    const after = await this.read();
    expectNone(
      'after the person of another workspace tried',
      after.rows.label.filter((row) => row.name === 'intruder').map(() => 'the outsider made a label'),
    );
    expect(fingerprint(after)).toBe(fingerprint(this.world));
  }

  private explain(error: unknown): Error {
    const message = error instanceof Error ? error.message : String(error);
    const shown = this.trace.slice(-30);
    return new Error(
      [
        `The sync properties failed for seed ${this.seed}.`,
        `Replay it: SYNC_PROPERTY_SEED=${this.seed} SYNC_PROPERTY_STEPS=${this.steps} pnpm --filter @thrustq/api test src/sync/sync-properties.spec.ts`,
        ...(this.trace.some((line) => line.includes('burst:'))
          ? [
              'The run had a burst of pushes at the same time. If it does not fail again, add SYNC_PROPERTY_SEQUENTIAL=1 (no race), or run it several times (a race).',
            ]
          : []),
        '',
        message,
        '',
        `The last ${shown.length} of ${this.trace.length} steps:`,
        ...shown,
      ].join('\n'),
      { cause: error },
    );
  }
}

describe.runIf(hasTestDatabase)('sync properties over random runs', () => {
  const database = setupTestDatabase();
  let app: INestApplication;

  beforeAll(async () => {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test', DATABASE_URL: database.url });
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(CONFIG)
      .useValue(config)
      .compile();
    app = configureApp(module.createNestApplication({ logger: false }));
    await app.init();
  });

  afterAll(() => {
    if (process.env.SYNC_PROPERTY_TALLY) {
      console.log(
        [...tally]
          .sort()
          .map(([key, n]) => `${n}\t${key}`)
          .join('\n'),
      );
    }
    return app?.close();
  });

  it.each(seeds)('holds the invariants for seed %i', { timeout: 120_000 }, async (seed) => {
    await new Run(app, database.db, seed, STEPS).execute();
  });

  // This fails when a change to the generator quietly stops exercising a mutation or a path, which would leave the
  // invariants "holding" over nothing. The seeds are fixed, but what they reach varies a little from run to run (ids the
  // server makes, the order rows come back in), and some mutations are applied only once or twice: so while one has not
  // been, further seeds are run, with the same invariants, up to three times as many again.
  it.skipIf(only !== undefined || RUNS < 16 || STEPS < DEFAULT_STEPS)(
    'exercised every mutation with a handler and every pull path',
    { timeout: 900_000 },
    async () => {
      const applied = (name: string) => tally.get(`${name} applied`) ?? 0;
      const never = () => Object.keys(mutationHandlers).filter((name) => applied(name) === 0);
      for (let seed = RUNS + 1; seed <= 4 * RUNS && never().length > 0; seed++) {
        await new Run(app, database.db, seed, STEPS).execute();
      }
      expect(never(), 'mutations that no run applied').toEqual([]);
      for (const key of [
        'pull purge.projects',
        'pull purge.teams',
        'pull bootstrap.projects after the first sync',
        'pull incremental changes',
        'pull by a person who left',
        'reset',
        'replay',
        'burst',
        'out and back',
        'guest reset',
      ]) {
        expect(tally.get(key) ?? 0, key).toBeGreaterThan(0);
      }
    },
  );
});
