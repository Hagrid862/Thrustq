import type { GhData } from './github.ts';
import {
  buildPlan,
  clip,
  commentBody,
  isImportOf,
  LABEL_NAME_MAX,
  labelColor,
  type Mapping,
  type Plan,
  type PlannedIssue,
  parseHeader,
} from './plan.ts';
import {
  ApiError,
  type CommentItem,
  type IssueDetail,
  type IssueSummary,
  idempotencyKey,
  type LabelRef,
  type Me,
  type Page,
  type Project,
  type Team,
  type ThrustqClient,
} from './thrustq.ts';

export interface ImportOptions {
  /** `owner/name`. */
  readonly repo: string;
  readonly dryRun: boolean;
  /** Import only the first N issues (a parent always comes before its sub-issues). */
  readonly limit: number | null;
  /** Default: the workspace the token's person is in. */
  readonly workspaceId: string | null;
}

export interface Deps {
  readonly client: ThrustqClient;
  readonly data: GhData;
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
  readonly repo: string;
  readonly workspace: string;
  readonly github: {
    readonly issues: number;
    readonly open: number;
    readonly completed: number;
    readonly notPlanned: number;
    readonly pullRequests: number;
    readonly comments: number;
  };
  /** In scope: the issues this run looks at (all of them, or the first `--limit`). */
  readonly scope: number;
  issues: { created: number; skipped: number; failed: number };
  comments: { created: number; skipped: number; failed: number };
  labels: { created: number; existing: number; failed: number };
  /** Labels added to issues an earlier run had made without them. */
  labelsAttached: number;
  /** Issues made as the sub-issue of another. */
  subIssues: number;
  /** Links of GitHub that Thrustq has no place for: its numbers (see `buildPlan`). */
  droppedLinks: readonly number[];
  byProject: Map<string, number>;
  failures: Failure[];
  /** Set when the run stopped before the end. */
  aborted: string | null;
}

/** Something that makes going on pointless: a bad token, or many failures in a row. */
export class FatalError extends Error {}

export class PreflightError extends Error {
  readonly problems: readonly string[];
  constructor(problems: readonly string[]) {
    super(`The import cannot start:\n${problems.map((problem) => `  - ${problem}`).join('\n')}`);
    this.name = 'PreflightError';
    this.problems = problems;
  }
}

const MAX_FAILURES_IN_A_ROW = 10;
export const EXISTING_QUERY = 'Imported from GitHub';

/** The `/api` path with an id or text made safe for it. */
const q = encodeURIComponent;

export interface Context {
  readonly options: ImportOptions;
  readonly deps: Deps;
  readonly repoUrl: string;
  readonly workspaceId: string;
  readonly workspaceName: string;
  readonly plan: Plan;
  readonly scope: readonly PlannedIssue[];
}

export function repoUrlOf(repo: string): string {
  return `https://github.com/${repo}`;
}

export function scopeOf(plan: Plan, limit: number | null): readonly PlannedIssue[] {
  return limit === null ? plan.issues : plan.issues.slice(0, limit);
}

/** Resolves the workspace and builds the plan. Only reads. */
export async function prepare(options: ImportOptions, deps: Deps): Promise<Context> {
  const me = await deps.client.get<Me>('/api/auth/me');
  const workspaceId = options.workspaceId ?? me.workspace?.id ?? null;
  if (workspaceId === null) throw new PreflightError(['The token’s person is in no workspace: pass --workspace <id>']);
  const repoUrl = repoUrlOf(options.repo);
  const plan = buildPlan(repoUrl, deps.data.issues, deps.data.comments, deps.mapping);
  return {
    options,
    deps,
    repoUrl,
    workspaceId,
    workspaceName: me.workspace?.id === workspaceId ? me.workspace.name : workspaceId,
    plan,
    scope: scopeOf(plan, options.limit),
  };
}

export interface Existing {
  readonly detail: IssueDetail;
  readonly comments: readonly CommentItem[];
}

/** The issues of the workspace that an earlier run made from this repository, by GitHub number. */
export async function loadExisting(context: Context): Promise<Map<number, Existing>> {
  const { client } = context.deps;
  const found = new Map<number, Existing>();
  let cursor: string | null = null;
  do {
    const page: Page<IssueSummary> = await client.get(
      `/api/workspaces/${context.workspaceId}/issues?q=${q(EXISTING_QUERY)}&sort=created_at&order=asc&limit=100${cursor ? `&cursor=${q(cursor)}` : ''}`,
    );
    for (const item of page.items) {
      const detail = await client.get<IssueDetail>(`/api/issues/${item.id}?comments_limit=100&activity_limit=1`);
      const number = parseHeader(detail.description, context.repoUrl);
      if (number === null) continue;
      if (found.has(number)) {
        context.deps.out(
          `warning: GitHub #${number} is in Thrustq twice (${found.get(number)?.detail.key}, ${detail.key}); the first is used`,
        );
        continue;
      }
      const comments = [...detail.comments.items];
      let more = detail.comments.next_cursor;
      while (more) {
        const next: Page<CommentItem> = await client.get(
          `/api/issues/${detail.id}/comments?limit=100&cursor=${q(more)}`,
        );
        comments.push(...next.items);
        more = next.next_cursor;
      }
      found.set(number, { detail, comments });
    }
    cursor = page.next_cursor;
  } while (cursor);
  return found;
}

interface Targets {
  readonly triageTeamId: string;
  /** Project id by lowercase GitHub label. */
  readonly projectIds: ReadonlyMap<string, { id: string; name: string }>;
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
  return { triageTeamId: team.id, projectIds };
}

function newReport(context: Context): Report {
  const { issues, comments, pullRequests } = context.deps.data;
  return {
    dryRun: context.options.dryRun,
    repo: context.options.repo,
    workspace: context.workspaceName,
    github: {
      issues: issues.length,
      open: issues.filter((issue) => issue.state === 'open').length,
      completed: issues.filter(
        (issue) => issue.state === 'closed' && issue.stateReason !== 'not_planned' && issue.stateReason !== 'duplicate',
      ).length,
      notPlanned: issues.filter(
        (issue) =>
          issue.state === 'closed' && (issue.stateReason === 'not_planned' || issue.stateReason === 'duplicate'),
      ).length,
      pullRequests,
      comments: comments.length,
    },
    scope: context.scope.length,
    issues: { created: 0, skipped: 0, failed: 0 },
    comments: { created: 0, skipped: 0, failed: 0 },
    labels: { created: 0, existing: 0, failed: 0 },
    labelsAttached: 0,
    subIssues: 0,
    droppedLinks: context.plan.droppedLinks,
    byProject: new Map(),
    failures: [],
    aborted: null,
  };
}

/** Keeps count of failures in a row, and stops at the ones that can't get better. */
class Tracker {
  private streak = 0;
  private readonly report: Report;
  constructor(report: Report) {
    this.report = report;
  }

  ok(): void {
    this.streak = 0;
  }

  fail(kind: 'issues' | 'comments' | 'labels', what: string, error: unknown): void {
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
      throw new FatalError(
        `${what}: ${error.message}. The token is not accepted for writing: stop here and check it (scope, expiry).`,
      );
    }
    this.report[kind].failed++;
    this.report.failures.push({ what, message: error instanceof Error ? error.message : String(error) });
    this.streak++;
    if (this.streak >= MAX_FAILURES_IN_A_ROW) {
      throw new FatalError(
        `Stopped after ${MAX_FAILURES_IN_A_ROW} failures in a row (the last: ${what}). Run it again after fixing the cause.`,
      );
    }
  }
}

/** The import itself, or with `dryRun` what it would do. It writes only through the API and never reads GitHub. */
export async function runImport(options: ImportOptions, deps: Deps): Promise<Report> {
  const context = await prepare(options, deps);
  const { client, out } = deps;
  const ws = `/api/workspaces/${context.workspaceId}`;
  const [teams, projects, labels] = await Promise.all([
    client.get<{ teams: Team[] }>(`${ws}/teams`),
    client.get<{ projects: Project[] }>(`${ws}/projects`),
    client.get<{ labels: LabelRef[] }>(`${ws}/labels`),
  ]);
  const targets = resolveTargets(deps.mapping, teams.teams, projects.projects);
  const existing = await loadExisting(context);
  const report = newReport(context);
  const tracker = new Tracker(report);

  try {
    const labelIds = await ensureLabels(context, labels.labels, report, tracker);
    const made = new Map<number, string>();
    for (const [number, entry] of existing) made.set(number, entry.detail.id);
    const projectNames = projectNamesOf(context.scope, deps.mapping, targets);

    for (const planned of context.scope) {
      const already = existing.get(planned.number);
      if (already) {
        report.issues.skipped++;
        out(`skip     #${planned.number} is ${already.detail.key}`);
        await attachLabels(context, planned, already.detail, labelIds, report, tracker);
        await importComments(context, planned, already.detail.id, already.comments, report, tracker);
        continue;
      }
      if (options.dryRun) {
        report.issues.created++;
        if (planned.parentNumber !== null) report.subIssues++;
        bump(report.byProject, projectNames.get(planned.number) ?? 'Triage');
        out(
          `would    #${planned.number} ${planned.status} ${planned.parentNumber !== null ? `(sub-issue of #${planned.parentNumber})` : ''}`.trimEnd(),
        );
        await importComments(context, planned, null, [], report, tracker);
        continue;
      }
      const parentId = planned.parentNumber === null ? null : (made.get(planned.parentNumber) ?? null);
      if (planned.parentNumber !== null && parentId === null) {
        tracker.fail(
          'issues',
          `#${planned.number}`,
          new Error(`its parent #${planned.parentNumber} is not in Thrustq (it failed above)`),
        );
        continue;
      }
      try {
        const body: Record<string, unknown> = {
          title: planned.title,
          description: planned.description,
          status: planned.status,
          label_ids: uniqueIds(
            planned.labels
              .map((name) => labelIds.get(name.toLowerCase()))
              .filter((id): id is string => id !== undefined),
          ),
        };
        if (parentId !== null) body.parent_id = parentId;
        else {
          const project =
            planned.projectLabel === null ? undefined : targets.projectIds.get(planned.projectLabel.toLowerCase());
          if (project) body.project_id = project.id;
          else body.team_id = targets.triageTeamId;
        }
        const created = await client.post<IssueDetail>(
          `${ws}/issues`,
          body,
          idempotencyKey(options.repo, `i${planned.number}`),
        );
        made.set(planned.number, created.id);
        report.issues.created++;
        if (parentId !== null) report.subIssues++;
        bump(report.byProject, created.project.name);
        tracker.ok();
        out(
          `created  #${planned.number} → ${created.key}${planned.comments.length > 0 ? ` (${planned.comments.length} comments)` : ''}`,
        );
        await importComments(context, planned, created.id, [], report, tracker);
      } catch (error) {
        if (error instanceof FatalError) throw error;
        tracker.fail('issues', `#${planned.number}`, error);
      }
    }
  } catch (error) {
    if (!(error instanceof FatalError)) throw error;
    report.aborted = error.message;
  }
  return report;
}

const bump = (counts: Map<string, number>, key: string): void => void counts.set(key, (counts.get(key) ?? 0) + 1);
const uniqueIds = (ids: readonly string[]): string[] => [...new Set(ids)];

/** The project each issue of the scope lands in, for the dry run's counts: a sub-issue is in its parent's. */
function projectNamesOf(scope: readonly PlannedIssue[], mapping: Mapping, targets: Targets): Map<number, string> {
  const names = new Map<number, string>();
  for (const planned of scope) {
    if (planned.parentNumber !== null) names.set(planned.number, names.get(planned.parentNumber) ?? 'Triage');
    else
      names.set(
        planned.number,
        (planned.projectLabel === null ? undefined : targets.projectIds.get(planned.projectLabel.toLowerCase()))
          ?.name ?? `Triage (${mapping.triageTeam})`,
      );
  }
  return names;
}

/** Makes the labels of the scope that the workspace lacks. Answers label id by lowercase GitHub name. */
async function ensureLabels(
  context: Context,
  existing: readonly LabelRef[],
  report: Report,
  tracker: Tracker,
): Promise<Map<string, string>> {
  const { client, out } = context.deps;
  const byName = new Map(existing.map((label) => [label.name.toLowerCase(), label.id]));
  const ids = new Map<string, string>();
  const colors = new Map<string, string>();
  for (const issue of context.scope) {
    for (const label of issue.source.labels) {
      if (!colors.has(label.name.toLowerCase())) colors.set(label.name.toLowerCase(), label.color);
    }
  }
  const names = new Map<string, string>();
  for (const issue of context.scope) for (const name of issue.labels) names.set(name.toLowerCase(), name);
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
        { name: thrustqName, color: labelColor(colors.get(lower) ?? '') },
        idempotencyKey(context.options.repo, `l-${lower}`),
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
    planned.labels.map((name) => labelIds.get(name.toLowerCase())).filter((id): id is string => id !== undefined),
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
        idempotencyKey(context.options.repo, `a${planned.number}-${labelId}`),
      );
      report.labelsAttached++;
      tracker.ok();
    } catch (error) {
      tracker.fail('labels', `label of #${planned.number}`, error);
    }
  }
}

/** Adds the comments of an issue that Thrustq lacks, oldest first. `issueId` is null in a dry run of a new issue. */
async function importComments(
  context: Context,
  planned: PlannedIssue,
  issueId: string | null,
  existing: readonly CommentItem[],
  report: Report,
  tracker: Tracker,
): Promise<void> {
  for (const comment of planned.comments) {
    if (existing.some((entry) => isImportOf(entry.body, comment))) {
      report.comments.skipped++;
      continue;
    }
    if (context.options.dryRun || issueId === null) {
      report.comments.created++;
      continue;
    }
    try {
      await context.deps.client.post(
        `/api/issues/${issueId}/comments`,
        { body: commentBody(comment) },
        idempotencyKey(context.options.repo, `c${comment.id}`),
      );
      report.comments.created++;
      tracker.ok();
    } catch (error) {
      tracker.fail('comments', `comment ${comment.url}`, error);
    }
  }
}
