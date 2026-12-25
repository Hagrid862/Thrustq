import { randomBytes } from 'node:crypto';
import {
  ApiError,
  type CommentItem,
  createdId,
  type IssueDetail,
  type IssueSummary,
  idempotencyKey,
  type LabelRef,
  type Me,
  type Page,
  type Project,
  type Team,
  type ThrustqClient,
} from './client.ts';
import { planRelations, RELATION_WORDS, type Relation } from './relations.ts';
import { type ImportSource, isCommentOf, type PlannedIssue } from './source.ts';
import { estimateOnScale, hasPlannedStatus, type StatusCounts, type TeamStatus, TeamStatuses } from './teams.ts';
import { clip, defuseMentions, existingQuery, LABEL_NAME_MAX, type LabelColor, type Mapping } from './text.ts';
import type { Unreadable } from './unreadable.ts';

// The run every importer shares: it resolves the workspace, team and projects, finds what an earlier run made by the
// header, makes the labels, issues and comments that are missing, and counts. It writes only through the API and
// never reads the source: that is done by the time it gets an `ImportSource`.

export interface ImportOptions {
  readonly dryRun: boolean;
  /** Import only the first N issues (a parent always comes before its sub-issues). */
  readonly limit: number | null;
  /** Default: the workspace the token's person is in. */
  readonly workspaceId: string | null;
}

export interface Deps {
  readonly client: ThrustqClient;
  readonly mapping: Mapping;
  /** One line of progress. */
  readonly out: (line: string) => void;
}

export interface Failure {
  readonly what: string;
  readonly message: string;
}

export interface Report {
  readonly dryRun: boolean;
  /** The name of the source: `GitHub`. */
  readonly source: string;
  /** What was imported from: `owner/name`. */
  readonly from: string;
  readonly workspace: string;
  /** The line the source gives about what it had (`ImportSource.summary`). */
  readonly sourceSummary: string;
  /** In scope: the issues this run looks at (all of them, or the first `--limit`). */
  readonly scope: number;
  issues: { created: number; skipped: number; failed: number };
  comments: { created: number; skipped: number; failed: number };
  labels: { created: number; existing: number; failed: number };
  /** `missing` are the ones whose other issue is not in Thrustq (outside the import or the limit, or it failed). */
  relations: { created: number; skipped: number; failed: number; missing: number };
  /** Team statuses made for the names of the source, and names that could not be made. */
  statuses: StatusCounts;
  /** Estimates of the new issues: set, or left in the header as the team's scale lacks the value. */
  estimates: { set: number; left: number };
  /** Labels added to issues an earlier run had made without them. */
  labelsAttached: number;
  /** Issues made as the sub-issue of another. */
  subIssues: number;
  /** Already imported issues whose title, description, status or priority is not what the source has now. */
  differing: number;
  /** Sub-issues made top-level: the mapping gives them another project than their parent's. */
  apart: number;
  /** Links of the source that Thrustq has no place for, of the issues in scope: the refs. */
  droppedLinks: string[];
  byProject: Map<string, number>;
  failures: Failure[];
  /** Issues not made because of something above them that could not be read (`leftWithParent`). */
  leftOut: Unreadable[];
  /** Set when the run stopped before the end. */
  aborted: string | null;
}

/** Something that makes going on pointless: a bad token, or many failures in a row. */
export class FatalError extends Error {}

/** Why the run does not send a write it knows would fail. */
class NotSent extends Error {}

export class PreflightError extends Error {
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    super(`The import cannot start:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
    this.name = 'PreflightError';
    this.problems = problems;
  }
}

const MAX_FAILURES_IN_A_ROW = 10;

/** The `/api` path with an id or text made safe for it. */
const q = encodeURIComponent;

export interface Context {
  readonly options: ImportOptions;
  readonly deps: Deps;
  readonly source: ImportSource;
  readonly workspaceId: string;
  readonly workspaceName: string;
  readonly scope: readonly PlannedIssue[];
  /**
   * The scope of every `Idempotency-Key`: the source's and the workspace's. The API keeps a key for the person, so
   * without the workspace an import made after a trial in another one would be answered with what the trial made, a 404.
   */
  readonly keyScope: string;
  /** The token's person: who made what an earlier run made, and part of the id of what a write creates (`createdId`). */
  readonly userId: string;
  /** Whether that person is an owner or admin of the workspace. */
  readonly admin: boolean;
  /** New in every run: part of the keys of the writes that are safe to send again (`runKey`). */
  readonly runId: string;
}

/**
 * The key of a write that Thrustq cannot do twice: a label (its name is unique), a label on an issue, a relation. The
 * API stores what it answered under a key for 30 days, a refusal too, so a key that stayed the same between runs would
 * repeat "the project is archived" after the project is restored, and call a removed relation made. It is the same for
 * the retries of one request, which is all these writes need. Issues and comments keep a key that never changes: there
 * it is a guard against making them twice.
 */
const runKey = (context: Context, item: string): string =>
  idempotencyKey(context.source.keyPrefix, context.keyScope, `${item}-${context.runId}`);

export function scopeOf(source: ImportSource, limit: number | null): readonly PlannedIssue[] {
  return limit === null ? source.issues : source.issues.slice(0, limit);
}

/** An issue as it is written: no text of a source mentions anyone. The marker is the first line of a body, so it too. */
const withoutMentions = (planned: PlannedIssue): PlannedIssue => ({
  ...planned,
  description: defuseMentions(planned.description),
  comments: planned.comments.map((comment) => ({
    ...comment,
    body: defuseMentions(comment.body),
    marker: defuseMentions(comment.marker),
  })),
});

/** Resolves the workspace and the scope. Only reads. */
export async function prepare(input: ImportSource, options: ImportOptions, deps: Deps): Promise<Context> {
  const source = { ...input, issues: input.issues.map(withoutMentions) };
  const me = await deps.client.get<Me>('/api/auth/me');
  // Lower case, so that an id typed in capitals makes the same keys.
  const workspaceId = (options.workspaceId ?? me.workspace?.id)?.toLowerCase() ?? null;
  if (workspaceId === null) throw new PreflightError(['The token’s person is in no workspace: pass --workspace <id>']);
  // The run makes issues in list order and finds a parent by what it has made, so a source that lists a sub-issue before
  // its parent would fail on the child. Say so before anything is written, in a dry run too. A parent that is not in the
  // list at all is fine: the run treats it as missing.
  const position = new Map(source.issues.map((planned, index) => [planned.ref, index]));
  const misplaced = source.issues.filter(
    (planned) =>
      planned.parentRef !== null && (position.get(planned.parentRef) ?? -1) > (position.get(planned.ref) ?? 0),
  );
  if (misplaced.length > 0) {
    throw new PreflightError([
      `${source.name}: issues must list a parent before its sub-issues (first wrong: ${misplaced[0]?.ref})`,
    ]);
  }
  return {
    options,
    deps,
    source,
    workspaceId,
    workspaceName: me.workspace?.id === workspaceId ? me.workspace.name : workspaceId,
    scope: scopeOf(source, options.limit),
    keyScope: `${source.scope}\n${workspaceId}`,
    userId: me.user.id,
    admin: me.workspace?.id === workspaceId && ['owner', 'admin'].includes(me.workspace.role),
    runId: randomBytes(6).toString('hex'),
  };
}

export interface Existing {
  readonly detail: IssueDetail;
  readonly comments: readonly CommentItem[];
}

/**
 * What an earlier run made under the key of this write, when the API names it: `422 idempotency_key_reused` after that
 * run sent another text than this one (#581), or `409` when its stored answer is gone and the row is still there (#637),
 * which may have an id the script cannot work out (`createdId`). The key is the source's item, so it is that item,
 * already there. Null for any other error.
 */
const madeBefore = (error: unknown): string | null =>
  error instanceof ApiError && (error.status === 409 || error.status === 422) ? error.resourceId : null;

/** An issue with all its comments, the first page of which came with it. */
async function withComments(client: ThrustqClient, detail: IssueDetail): Promise<Existing> {
  const comments = [...detail.comments.items];
  let more = detail.comments.next_cursor;
  while (more) {
    const next: Page<CommentItem> = await client.get(`/api/issues/${detail.id}/comments?limit=100&cursor=${q(more)}`);
    comments.push(...next.items);
    more = next.next_cursor;
  }
  return { detail, comments };
}

const readImported = async (client: ThrustqClient, id: string): Promise<Existing> =>
  withComments(client, await client.get<IssueDetail>(`/api/issues/${id}?comments_limit=100&activity_limit=1`));

/** The key of an issue or a comment: the same in every run. */
const lastingKey = (context: Context, item: string): string =>
  idempotencyKey(context.source.keyPrefix, context.keyScope, item);

/**
 * That key as runs before #572 sent it, without the workspace. A new key is not answered with what such a run made, so
 * the run looks for it by its id (`createdId`): that holds when its header or first line was rewritten in Thrustq.
 */
const earlierKey = (context: Context, item: string): string =>
  idempotencyKey(context.source.keyPrefix, context.source.scope, item);

/**
 * The item of a sub-issue of the source made top-level (its parent is a sub-issue in Thrustq). Its own, since the API may
 * still hold a refusal of it as a sub-issue under the other one.
 */
const topLevelItem = (ref: string): string => `i${ref}-top`;

/**
 * The ids an earlier run can have made this issue or comment with, from either key (`createdId`). A run looks for them
 * as well as for the header or the first line, which may have been rewritten in Thrustq.
 */
const madeIds = (context: Context, item: string, row: 'issue' | 'comment'): string[] =>
  [earlierKey(context, item), lastingKey(context, item)].map((key) => createdId(context.userId, key, row));

/** An issue by the id of what made it, or null when the workspace has none. */
async function issueById(context: Context, id: string): Promise<IssueDetail | null> {
  try {
    return await context.deps.client.get<IssueDetail>(
      `/api/issues/${id}?workspace_id=${context.workspaceId}&comments_limit=100&activity_limit=1`,
    );
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

/**
 * Whether the token's person made an issue that looks like the one an earlier run made. The header is ordinary text and
 * an id is chosen when the row is made, so who made it is checked too.
 */
function isOwn(context: Context, ref: string, detail: IssueDetail, by: 'header' | 'id'): boolean {
  if (detail.creator.id === context.userId) return true;
  const { source } = context;
  context.deps.out(
    `warning: ${source.name} ${source.labelOf(ref)}: ${detail.key} has its ${by}, but ${detail.creator.name ?? 'someone else'} made it, not the token’s person: it is left alone`,
  );
  return false;
}

/**
 * The ids an earlier run can have made the issue of a ref with, as a sub-issue or made top-level. `spelled` is the scope
 * as the issue's header writes it, when that run may have made its keys of it.
 */
function madeIssueIds(context: Context, ref: string, spelled: string | null = null): string[] {
  const under = (ctx: Context) => [
    ...madeIds(ctx, `i${ref}`, 'issue'),
    createdId(ctx.userId, lastingKey(ctx, topLevelItem(ref)), 'issue'),
  ];
  if (spelled === null || spelled === context.source.scope) return under(context);
  const then = {
    ...context,
    source: { ...context.source, scope: spelled },
    keyScope: `${spelled}\n${context.workspaceId}`,
  };
  return [...under(context), ...under(then)];
}

/** The issues of the workspace that an earlier run made from this source and scope, by ref. */
export async function loadExisting(context: Context): Promise<Map<string, Existing>> {
  const { client } = context.deps;
  const { source } = context;
  const found = new Map<string, Existing>();
  let cursor: string | null = null;
  do {
    const page: Page<IssueSummary> = await client.get(
      `/api/workspaces/${context.workspaceId}/issues?q=${q(existingQuery(source.name))}&sort=created_at&order=asc&limit=100${cursor ? `&cursor=${q(cursor)}` : ''}`,
    );
    for (const item of page.items) {
      const imported = await readImported(client, item.id);
      const { detail } = imported;
      const ref = source.refOfHeader(detail.description);
      if (ref === null || !isOwn(context, ref, detail, 'header')) continue;
      // The person's own issue can have the header in its text without being an import: its id has to be one that a
      // run makes.
      const spelled = source.scopeOfHeader?.(detail.description) ?? null;
      if (!madeIssueIds(context, ref, spelled).includes(detail.id)) {
        context.deps.out(
          `warning: ${source.name} ${source.labelOf(ref)}: ${detail.key} has its header, but the import did not make it: it is left alone`,
        );
        continue;
      }
      const first = found.get(ref);
      if (first) {
        context.deps.out(
          `warning: ${source.name} ${source.labelOf(ref)} is in Thrustq twice (${first.detail.key}, ${detail.key}); the first is used`,
        );
        continue;
      }
      found.set(ref, imported);
    }
    cursor = page.next_cursor;
  } while (cursor);
  for (const planned of context.scope) {
    if (found.has(planned.ref)) continue;
    // Also when the plan gives it no parent now: the source may have changed since a run made it top-level.
    for (const id of madeIssueIds(context, planned.ref)) {
      const detail = await issueById(context, id);
      if (!detail) continue;
      if (!isOwn(context, planned.ref, detail, 'id')) continue;
      found.set(planned.ref, await withComments(client, detail));
      break;
    }
  }
  return found;
}

interface Targets {
  readonly triageTeamId: string;
  readonly triageProjectId: string;
  /** Project id by lowercase key of the mapping. */
  readonly projectIds: ReadonlyMap<string, { id: string; name: string }>;
  /** Name by id of every archived project: nothing is written into one. */
  readonly archived: ReadonlyMap<string, string>;
  /** Team id by project id. */
  readonly teamOfProject: ReadonlyMap<string, string>;
  /** Estimate scale by team id. */
  readonly scales: ReadonlyMap<string, string>;
}

/** Finds the team and projects of the mapping. All the problems at once, so the owner fixes the file in one go. */
export function resolveTargets(mapping: Mapping, teams: readonly Team[], projects: readonly Project[]): Targets {
  const problems: string[] = [];
  const team = teams.find((entry) => entry.name.toLowerCase() === mapping.triageTeam.toLowerCase());
  if (!team) {
    problems.push(
      `no team called "${mapping.triageTeam}" (teams you can see: ${teams.map((entry) => entry.name).join(', ') || 'none'})`,
    );
  }
  const projectIds = new Map<string, { id: string; name: string }>();
  for (const [label, wanted] of Object.entries(mapping.projects)) {
    const lower = wanted.toLowerCase();
    const live = projects.filter((entry) => !entry.archived);
    const byPrefix = live.filter((entry) => entry.prefix.toLowerCase() === lower);
    const matches = byPrefix.length > 0 ? byPrefix : live.filter((entry) => entry.name.toLowerCase() === lower);
    if (matches.length === 0) problems.push(`label "${label}": no project called "${wanted}" (name or prefix)`);
    else if (matches.length > 1) problems.push(`label "${label}": "${wanted}" is several projects; use the prefix`);
    else if (matches[0]) projectIds.set(label.toLowerCase(), { id: matches[0].id, name: matches[0].name });
  }
  if (problems.length > 0 || !team) throw new PreflightError(problems);
  const archived = new Map(projects.filter((entry) => entry.archived).map((entry) => [entry.id, entry.name] as const));
  return {
    triageTeamId: team.id,
    triageProjectId: team.default_project_id,
    projectIds,
    archived,
    teamOfProject: new Map(projects.map((entry) => [entry.id, entry.team_id])),
    scales: new Map(teams.map((entry) => [entry.id, entry.estimate_scale ?? 'none'])),
  };
}

/** The team and projects of the mapping, read from the workspace. */
export async function loadTargets(context: Context): Promise<Targets> {
  const { client, mapping } = context.deps;
  const ws = `/api/workspaces/${context.workspaceId}`;
  const [{ teams }, { projects }] = await Promise.all([
    client.get<{ teams: Team[] }>(`${ws}/teams`),
    client.get<{ projects: Project[] }>(`${ws}/projects`),
  ]);
  return resolveTargets(mapping, teams, projects);
}

function newReport(context: Context): Report {
  const { source } = context;
  const inScope = new Set(context.scope.map((planned) => planned.ref));
  return {
    dryRun: context.options.dryRun,
    source: source.name,
    from: source.scope,
    workspace: context.workspaceName,
    sourceSummary: source.summary,
    scope: context.scope.length,
    issues: { created: 0, skipped: 0, failed: 0 },
    comments: { created: 0, skipped: 0, failed: 0 },
    labels: { created: 0, existing: 0, failed: 0 },
    relations: { created: 0, skipped: 0, failed: 0, missing: 0 },
    statuses: { made: 0, notMade: 0 },
    estimates: { set: 0, left: 0 },
    labelsAttached: 0,
    subIssues: 0,
    differing: 0,
    apart: 0,
    droppedLinks: source.droppedLinks.filter((ref) => inScope.has(ref)),
    byProject: new Map(),
    failures: [],
    leftOut: [],
    aborted: null,
  };
}

/**
 * A failure of one write alone: the API refused it (400: text it won't take; 404: something the person can't see; 409: a
 * rule of the data), or the run did not send it. The same write fails in every run and says nothing about the next one,
 * so it must not stop the rest. A 429 or a 408 is not one: the next write meets it too.
 */
const isRefusal = (error: unknown): boolean =>
  error instanceof NotSent ||
  (error instanceof ApiError && error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status));

/**
 * Keeps count of the failures in a row that may be of the server or the network, and stops the run when going on is
 * pointless.
 */
class Tracker {
  private streak = 0;
  private readonly report: Report;
  constructor(report: Report) {
    this.report = report;
  }

  ok(): void {
    this.streak = 0;
  }

  fail(kind: 'issues' | 'comments' | 'labels' | 'relations', what: string, error: unknown): void {
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      throw new FatalError(
        `${what}: ${error.message}. The token is not accepted for writing: stop here and check it (scope, expiry).`,
      );
    }
    this.report[kind].failed++;
    this.report.failures.push({ what, message: error instanceof Error ? error.message : String(error) });
    // A refusal is a rule about this one write (409: an archived project; 404: an issue the person can't see; 422: a key
    // an earlier run used for a refused one), and says nothing about the next one. It neither counts nor is a success,
    // so the failures before it stay in the row.
    if (isRefusal(error)) return;
    this.streak++;
    if (this.streak >= MAX_FAILURES_IN_A_ROW) {
      throw new FatalError(
        `Stopped after ${MAX_FAILURES_IN_A_ROW} failures in a row (the last: ${what}). Run it again after fixing the cause.`,
      );
    }
  }
}

/** The import itself, or with `dryRun` what it would do. It writes only through the API and never reads the source. */
export async function runImport(source: ImportSource, options: ImportOptions, deps: Deps): Promise<Report> {
  const context = await prepare(source, options, deps);
  const { client, out } = deps;
  const ws = `/api/workspaces/${context.workspaceId}`;
  const [targets, labels] = await Promise.all([
    loadTargets(context),
    client.get<{ labels: LabelRef[] }>(`${ws}/labels`),
  ]);
  // The API stores a refusal under the write's key and repeats it for 30 days, and the key of an issue or a comment
  // stays the same: so no issue or comment is sent into an archived project, and restoring it is enough for the next run.
  // Labels and relations are sent: their keys are new in every run.
  const closed = (projectId: string): NotSent | null => {
    const name = targets.archived.get(projectId);
    return name === undefined ? null : new NotSent(`not sent: the project "${name}" is archived`);
  };
  const existing = await loadExisting(context);
  const report = newReport(context);
  const tracker = new Tracker(report);

  try {
    const labelIds = await ensureLabels(context, labels.labels, report, tracker);
    const made = new Map<string, string>();
    for (const [ref, entry] of existing) made.set(ref, entry.detail.id);
    const places = placeIssues(context.scope, deps.mapping, targets, existing);
    const teamStatuses = await loadTeamStatuses(context, report);
    // The issues a real run would have made by the time it comes to the relations: only a dry run fills this.
    const wouldMake = new Set<string>();
    /** An issue that is in Thrustq: say how it differs, and add what it lacks. */
    const complete = async (planned: PlannedIssue, already: Existing): Promise<void> => {
      report.issues.skipped++;
      const changed = differences(planned, already.detail);
      const place = places.get(planned.ref) as Placement;
      const found = misplacement(source, planned, already, place, existing);
      if (changed.length > 0 || found?.kind === 'wrong') report.differing++;
      const note = changed.length > 0 ? ` (differs from ${source.name}: ${changed.join(', ')})` : '';
      out(`skip     ${source.labelOf(planned.ref)} is ${already.detail.key}${note}`);
      // A sub-issue whose mapping names another project than its parent's has a warning of its own.
      if (found && !(place.apart && already.detail.parent !== null)) {
        const todo = found.kind === 'wrong' ? 'move it by hand' : 'check that it belongs there';
        out(
          `warning: ${source.labelOf(planned.ref)} (${already.detail.key}): ${found.problem}: it is left there, ${todo}`,
        );
      }
      await attachLabels(context, planned, already.detail, labelIds, report, tracker);
      const blocked = closed(already.detail.project.id);
      await importComments(context, planned, already.detail.id, already.comments, blocked, report, tracker);
    };

    const left = new Set<string>();
    for (const planned of context.scope) {
      const already = existing.get(planned.ref);
      const without = already ? null : leftWithParent(source, planned, existing, left);
      if (without) {
        left.add(planned.ref);
        report.leftOut.push(without);
        out(`leave    ${without.ref}: ${without.message}`);
        continue;
      }
      const { project, apart, followed } = places.get(planned.ref) as Placement;
      // Thrustq keeps a sub-issue in its parent's project, so one that belongs elsewhere is not made a sub-issue.
      const elsewhere =
        apart && planned.parentRef !== null
          ? `not a sub-issue of ${source.labelOf(planned.parentRef)}: that one is in ${apart.parent.name}`
          : null;
      const parent = planned.parentRef === null ? undefined : existing.get(planned.parentRef)?.detail;
      // Thrustq has one level: a sub-issue there takes none of its own. The source's plan may have changed since it was
      // made (it got a sub-issue, so the plan now keeps that link and not its own). The new one is made top-level.
      const nested = !apart && parent?.parent ? parent : undefined;
      if (nested && !already?.detail.parent) report.droppedLinks.push(planned.ref);
      if (already) {
        if (apart && already.detail.parent !== null) {
          out(
            `warning: ${source.labelOf(planned.ref)} (${already.detail.key}) is a sub-issue in ${already.detail.project.name}, but the mapping gives it ${apart.own.name}: it is left there, move it by hand`,
          );
        }
        await complete(planned, already);
        continue;
      }
      // Named in the request: the project of what is above it, not one that a key of the mapping would give.
      const named = planned.placeBy !== undefined || followed?.id === project.id;
      const into = parent && !apart ? parent.project : named ? project : null;
      const blocked = into ? closed(into.id) : null;
      if (blocked) {
        tracker.fail('issues', source.labelOf(planned.ref), blocked);
        continue;
      }
      const teamId = targets.teamOfProject.get((nested?.project ?? project).id) ?? targets.triageTeamId;
      const estimate = estimateOnScale(targets.scales.get(teamId), planned.estimate);
      const countEstimate = (): void => {
        if (planned.estimate !== undefined) report.estimates[estimate === undefined ? 'left' : 'set']++;
      };
      const parentRef = apart || nested ? null : planned.parentRef;
      const flattened =
        nested && planned.parentRef !== null
          ? `(top-level: ${source.labelOf(planned.parentRef)} is a sub-issue in Thrustq)`
          : '';
      if (options.dryRun) {
        report.issues.created++;
        wouldMake.add(planned.ref);
        countEstimate();
        if (planned.statusName !== undefined) await teamStatuses.idFor(teamId, planned.statusName, planned.status);
        if (parentRef !== null) report.subIssues++;
        if (elsewhere) report.apart++;
        bump(report.byProject, project.name);
        const note = elsewhere
          ? `(in ${project.name}, ${elsewhere})`
          : parentRef !== null
            ? `(sub-issue of ${source.labelOf(parentRef)})`
            : flattened;
        out(`would    ${source.labelOf(planned.ref)} ${planned.status} ${note}`.trimEnd());
        await importComments(context, planned, null, [], null, report, tracker);
        continue;
      }
      const parentId = parentRef === null ? null : (made.get(parentRef) ?? null);
      if (parentRef !== null && parentId === null) {
        tracker.fail(
          'issues',
          source.labelOf(planned.ref),
          new NotSent(`its parent ${source.labelOf(parentRef)} is not in Thrustq (it failed above)`),
        );
        continue;
      }
      try {
        const statusId =
          planned.statusName === undefined
            ? undefined
            : await teamStatuses.idFor(teamId, planned.statusName, planned.status);
        const body: Record<string, unknown> = {
          title: planned.title,
          description: planned.description,
          // The API takes one of the two.
          ...(statusId === undefined ? { status: planned.status } : { status_id: statusId }),
          ...(estimate === undefined ? {} : { estimate }),
          label_ids: uniqueIds(
            planned.labels
              .map((label) => labelIds.get(label.name.toLowerCase()))
              .filter((id): id is string => id !== undefined),
          ),
        };
        // A source with no priority leaves the key out, so the API's default stands.
        if (planned.priority !== undefined) body.priority = planned.priority;
        if (parentId !== null) body.parent_id = parentId;
        else if (nested) body.project_id = nested.project.id;
        else if (named) body.project_id = project.id;
        else {
          const project =
            planned.projectKey === null ? undefined : targets.projectIds.get(planned.projectKey.toLowerCase());
          if (project) body.project_id = project.id;
          else body.team_id = targets.triageTeamId;
        }
        const item = apart || nested ? topLevelItem(planned.ref) : `i${planned.ref}`;
        const answer = await client.create<IssueDetail>(`${ws}/issues`, body, lastingKey(context, item));
        const created = answer.value;
        made.set(planned.ref, created.id);
        tracker.ok();
        // Made since this run read the workspace (a run alongside it): nothing was made now.
        if (answer.replayed) {
          const imported = await withComments(client, created);
          existing.set(planned.ref, imported);
          await complete(planned, imported);
          continue;
        }
        report.issues.created++;
        countEstimate();
        if (parentId !== null) report.subIssues++;
        if (elsewhere) report.apart++;
        bump(report.byProject, created.project.name);
        const count = planned.comments.length > 0 ? `(${planned.comments.length} comments)` : '';
        const line =
          `${`created  ${source.labelOf(planned.ref)} → ${created.key} ${flattened}`.trimEnd()} ${count}`.trimEnd();
        out(elsewhere ? `${line}, ${elsewhere}` : line);
        await importComments(context, planned, created.id, [], null, report, tracker);
      } catch (error) {
        if (error instanceof FatalError) throw error;
        const id = madeBefore(error);
        if (id === null) {
          tracker.fail('issues', source.labelOf(planned.ref), error);
          continue;
        }
        // Made by an earlier run whose header is gone (edited in Thrustq), and the source changed since.
        let imported: Existing;
        try {
          imported = await readImported(client, id);
        } catch (readError) {
          tracker.fail('issues', source.labelOf(planned.ref), readError);
          continue;
        }
        existing.set(planned.ref, imported);
        made.set(planned.ref, id);
        tracker.ok();
        await complete(planned, imported);
      }
    }
    // Last, when every issue of the run exists: a relation may point at one made after the issue that lists it.
    await importRelations(context, existing, made, wouldMake, report, tracker);
  } catch (error) {
    if (!(error instanceof FatalError)) throw error;
    report.aborted = error.message;
  }
  return report;
}

/**
 * What of an imported issue is not as the source has it now. A run does not change it, since it cannot tell a change at
 * the source from one made in Thrustq; `verify` lists it.
 */
function differences(planned: PlannedIssue, detail: IssueDetail): string[] {
  const found: string[] = [];
  // The API stores a title trimmed.
  if (detail.title !== planned.title.trim()) found.push('title');
  if (detail.description !== planned.description) found.push('description');
  if (!hasPlannedStatus(planned, detail)) found.push('status');
  if (planned.priority !== undefined && detail.priority !== planned.priority) found.push('priority');
  return found;
}

/**
 * An issue that is not in Thrustq and is not to be made yet, with why: its parent is not there and cannot be made (it
 * could not be read, or is itself in `left`, the refs left out before it), or the source cannot tell its project and
 * nothing in Thrustq says. Null for every other issue.
 */
export function leftWithParent(
  source: ImportSource,
  planned: PlannedIssue,
  existing: ReadonlyMap<string, Existing>,
  left: ReadonlySet<string> = new Set(),
): Unreadable | null {
  const { ref, parentRef, placeBy } = planned;
  const without = (message: string) => ({ ref: source.labelOf(ref), message });
  if (
    parentRef !== null &&
    !existing.has(parentRef) &&
    (source.unreadableRefs?.has(parentRef) || left.has(parentRef))
  ) {
    return without(`left out with its parent ${source.labelOf(parentRef)}`);
  }
  if (placeBy === undefined || placeBy.some((above) => existing.has(above))) return null;
  const blocking = source.labelOf(placeBy.at(-1) as string);
  return without(`left out: which project it belongs in cannot be told while ${blocking}, above it, cannot be read`);
}

/** What is to be said about the project an issue of an earlier run is in. */
export interface Misplacement {
  /**
   * `wrong`: the mapping or what is above the issue gives another one. `untold`: which one it should be cannot be told,
   * so nothing says it is in a wrong one, and `verify` does not count it.
   */
  readonly kind: 'wrong' | 'untold';
  readonly problem: string;
}

/**
 * Whether the project of an issue of an earlier run is to be said something about, or null. That run may have had a wrong
 * parent, or less of what is above the issue than the source gives now; or the issue was moved in Thrustq on purpose. So
 * nothing is moved, it is only said.
 */
export function misplacement(
  source: ImportSource,
  planned: PlannedIssue,
  already: Existing,
  place: Placement,
  existing: ReadonlyMap<string, Existing>,
): Misplacement | null {
  const actual = already.detail.project;
  // A mapping of its own says where it goes, whatever cannot be read above it.
  if (planned.projectKey === null && leftWithParent(source, planned, existing)) {
    const blocking = source.labelOf(planned.placeBy?.at(-1) ?? (planned.parentRef as string));
    const problem = `project is ${actual.name}, and which one it should be cannot be told while ${blocking}, above it, cannot be read`;
    return { kind: 'untold', problem };
  }
  const { wanted, followed } = place;
  if (!wanted || wanted.id === actual.id || followed?.id === actual.id) return null;
  return { kind: 'wrong', problem: `project is ${actual.name}, expected ${(followed ?? wanted).name}` };
}

const bump = (counts: Map<string, number>, key: string): void => void counts.set(key, (counts.get(key) ?? 0) + 1);
const uniqueIds = (ids: readonly string[]): string[] => [...new Set(ids)];

type ProjectRef = Pick<Project, 'id' | 'name'>;

export interface Placement {
  /** The project an issue of an earlier run is in, or the one a new issue is made in. */
  readonly project: ProjectRef;
  /** Set for a sub-issue whose own mapping names another project than its parent's. */
  readonly apart: { readonly own: ProjectRef; readonly parent: ProjectRef } | null;
  /**
   * Where the mapping or what is above the issue puts it, whatever project it is in now. Undefined when neither says
   * anything: it then starts in Triage, which people move issues out of.
   */
  readonly wanted: ProjectRef | undefined;
  /** Where what the issue `follows` is now, when that is not Triage: right for it too. */
  readonly followed: ProjectRef | undefined;
}

/** Where each issue of the scope is or will be. A sub-issue with no mapping of its own goes with its parent. */
export function placeIssues(
  scope: readonly PlannedIssue[],
  mapping: Mapping,
  targets: Targets,
  existing: ReadonlyMap<string, Existing>,
): Map<string, Placement> {
  const places = new Map<string, Placement>();
  const triage = { id: targets.triageProjectId, name: `Triage (${mapping.triageTeam})` };
  for (const planned of scope) {
    const own = planned.projectKey === null ? undefined : targets.projectIds.get(planned.projectKey.toLowerCase());
    // A parent that is not in the scope (it could not be read this time) may still be in Thrustq from an earlier run.
    const parent =
      planned.parentRef === null
        ? undefined
        : (places.get(planned.parentRef)?.project ?? existing.get(planned.parentRef)?.detail.project);
    const apart = own && parent && own.id !== parent.id ? { own, parent } : null;
    const above = planned.placeBy?.map((ref) => existing.get(ref)?.detail.project).find((found) => found !== undefined);
    const nearest = planned.follows
      ?.map((ref) => existing.get(ref)?.detail.project)
      .find((found) => found !== undefined);
    const followed = nearest?.id === triage.id ? undefined : nearest;
    const wanted = apart?.own ?? parent ?? own ?? above;
    // Unlike a sub-issue, it does not have to go there: when that project is archived, it is made where `wanted` says.
    const along = followed && !targets.archived.has(followed.id) ? followed : undefined;
    const project = existing.get(planned.ref)?.detail.project ?? along ?? wanted ?? triage;
    places.set(planned.ref, { project, apart, wanted, followed });
  }
  return places;
}

/** The statuses of the workspace's teams, read only for a source that names statuses. */
async function loadTeamStatuses(context: Context, report: Report): Promise<TeamStatuses> {
  const { client, out } = context.deps;
  const named = context.scope.some((planned) => planned.statusName !== undefined);
  const list = named
    ? await client.get<{ team_statuses?: TeamStatus[] }>(`/api/workspaces/${context.workspaceId}/statuses`)
    : {};
  return new TeamStatuses(list.team_statuses ?? [], {
    // A server without team statuses lists none: nothing to match or make there.
    mayMake: context.admin && list.team_statuses !== undefined,
    dryRun: context.options.dryRun,
    make: (teamId, name, category) =>
      client.post<TeamStatus>(
        `/api/workspaces/${context.workspaceId}/teams/${teamId}/statuses`,
        { name, category },
        runKey(context, `s-${teamId}-${name}`),
      ),
    out,
    counts: report.statuses,
  });
}

/** Makes the labels of the scope that the workspace lacks. Answers label id by lowercase name. */
async function ensureLabels(
  context: Context,
  existing: readonly LabelRef[],
  report: Report,
  tracker: Tracker,
): Promise<Map<string, string>> {
  const { client, out } = context.deps;
  const byName = new Map(existing.map((label) => [label.name.toLowerCase(), label.id]));
  const ids = new Map<string, string>();
  // The first issue that has a label sets its colour, so the same label always gets the same one.
  const colors = new Map<string, LabelColor>();
  const names = new Map<string, string>();
  for (const issue of context.scope) {
    for (const label of issue.labels) {
      if (!colors.has(label.name.toLowerCase())) colors.set(label.name.toLowerCase(), label.color);
      names.set(label.name.toLowerCase(), label.name);
    }
  }
  for (const [lower, name] of [...names].sort(([a], [b]) => a.localeCompare(b))) {
    const thrustqName = clip(name, LABEL_NAME_MAX);
    const have = byName.get(thrustqName.toLowerCase());
    if (have) {
      ids.set(lower, have);
      report.labels.existing++;
      continue;
    }
    if (context.options.dryRun) {
      report.labels.created++;
      out(`would    label "${thrustqName}"`);
      continue;
    }
    try {
      const made = await client.post<LabelRef>(
        `/api/workspaces/${context.workspaceId}/labels`,
        { name: thrustqName, color: colors.get(lower) ?? 'blue' },
        runKey(context, `l-${lower}`),
      );
      ids.set(lower, made.id);
      byName.set(made.name.toLowerCase(), made.id);
      report.labels.created++;
      tracker.ok();
      out(`created  label "${made.name}" (${made.color})`);
    } catch (error) {
      tracker.fail('labels', `label "${thrustqName}"`, error);
    }
  }
  return ids;
}

/** Adds the labels an issue of an earlier run lacks (a label that failed to be made, then was). Never removes one. */
async function attachLabels(
  context: Context,
  planned: PlannedIssue,
  detail: IssueDetail,
  labelIds: ReadonlyMap<string, string>,
  report: Report,
  tracker: Tracker,
): Promise<void> {
  const have = new Set(detail.labels.map((label) => label.id));
  const missing = uniqueIds(
    planned.labels
      .map((label) => labelIds.get(label.name.toLowerCase()))
      .filter((id): id is string => id !== undefined),
  ).filter((id) => !have.has(id));
  for (const labelId of missing) {
    if (context.options.dryRun) {
      report.labelsAttached++;
      continue;
    }
    try {
      await context.deps.client.post(
        `/api/issues/${detail.id}/labels`,
        { label_id: labelId },
        runKey(context, `a${planned.ref}-${labelId}`),
      );
      report.labelsAttached++;
      tracker.ok();
    } catch (error) {
      tracker.fail('labels', `label of ${context.source.labelOf(planned.ref)}`, error);
    }
  }
}

/**
 * Whether an issue of an earlier run already lists the relation. Either end will do: both read the same row, and one may
 * have more relations than the API lists. A repeat of the write would change nothing, so a miss here only costs one.
 */
export function hasRelation(relation: Relation, from: Existing | undefined, to: Existing | undefined): boolean {
  if (!from || !to) return false;
  const turned = { blocks: 'blocked_by', related: 'related', duplicate_of: 'duplicated_by' }[relation.type];
  return (
    from.detail.relations.some((entry) => entry.type === relation.type && entry.issue.id === to.detail.id) ||
    to.detail.relations.some((entry) => entry.type === turned && entry.issue.id === from.detail.id)
  );
}

/** Makes the relations the scope lists that Thrustq lacks, between issues that are in it now or from an earlier run. */
async function importRelations(
  context: Context,
  existing: ReadonlyMap<string, Existing>,
  made: ReadonlyMap<string, string>,
  wouldMake: ReadonlySet<string>,
  report: Report,
  tracker: Tracker,
): Promise<void> {
  const { source } = context;
  const { client, out } = context.deps;
  for (const relation of planRelations(context.scope)) {
    const what = `${source.labelOf(relation.from)} ${RELATION_WORDS[relation.type]} ${source.labelOf(relation.to)}`;
    if (![relation.from, relation.to].every((ref) => made.has(ref) || wouldMake.has(ref))) {
      report.relations.missing++;
      continue;
    }
    if (hasRelation(relation, existing.get(relation.from), existing.get(relation.to))) {
      report.relations.skipped++;
      continue;
    }
    if (context.options.dryRun) {
      report.relations.created++;
      out(`would    ${what}`);
      continue;
    }
    try {
      await client.post(
        `/api/issues/${made.get(relation.from)}/relations`,
        { type: relation.type, related_issue: made.get(relation.to) },
        runKey(context, `r-${relation.type}-${relation.from}-${relation.to}`),
      );
      report.relations.created++;
      tracker.ok();
      out(`created  ${what}`);
    } catch (error) {
      tracker.fail('relations', `relation ${what}`, error);
    }
  }
}

/** Adds the comments of an issue that Thrustq lacks, oldest first. `issueId` is null in a dry run of a new issue. */
async function importComments(
  context: Context,
  planned: PlannedIssue,
  issueId: string | null,
  existing: readonly CommentItem[],
  blocked: NotSent | null,
  report: Report,
  tracker: Tracker,
): Promise<void> {
  // As with the header of an issue, the first line is ordinary text, so only the person's own comments count.
  const own = existing.filter((entry) => entry.author.id === context.userId);
  // The first comment of the thread in Thrustq, by the id in the source of each comment that is there.
  const threads = new Map<string, string>();
  for (const comment of planned.comments) {
    const ids = madeIds(context, `c${comment.id}`, 'comment');
    const already = own.find((entry) => ids.includes(entry.id) || isCommentOf(comment, entry.body));
    if (already) {
      threads.set(comment.id, already.parent_id ?? already.id);
      report.comments.skipped++;
      continue;
    }
    if (blocked) {
      tracker.fail('comments', `comment ${comment.label}`, blocked);
      continue;
    }
    if (context.options.dryRun || issueId === null) {
      report.comments.created++;
      continue;
    }
    // A reply whose thread is not there (left out, or it failed) comes in as a comment of its own.
    const thread = comment.parentId === undefined ? undefined : threads.get(comment.parentId);
    try {
      const answer = await context.deps.client.create<CommentItem>(
        `/api/issues/${issueId}/comments`,
        { body: comment.body, ...(thread === undefined ? {} : { parent_id: thread }) },
        lastingKey(context, `c${comment.id}`),
      );
      threads.set(comment.id, answer.value.parent_id ?? answer.value.id);
      if (answer.replayed) report.comments.skipped++;
      else report.comments.created++;
      tracker.ok();
    } catch (error) {
      // Made by an earlier run and not among the comments now: deleted in Thrustq. No thread to reply in: a reply to
      // it comes in as a comment of its own.
      if (madeBefore(error) !== null) {
        report.comments.skipped++;
        tracker.ok();
        continue;
      }
      tracker.fail('comments', `comment ${comment.label}`, error);
    }
  }
}
