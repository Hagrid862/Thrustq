/**
 * A small in-memory server for the fault-injection tests (#209): the real protocol over a tiny domain, so the local
 * copy can be compared with "what the server holds and the person may see". Imported only by tests.
 *
 * It keeps what the real server keeps that the protocol depends on: a change log with a per-workspace `seq`, numbers
 * from a per-project counter, a stored result per `(client_id, mutation_id)` that a replay gets back, rows under an
 * issue that follow the issue's project, and a pull that collapses the log, purges what the person can no longer see
 * and bootstraps what they now can. It knows these mutations: `issue.create`, `issue.set_title`, `issue.set_status`,
 * `issue.set_priority`, `issue.set_description`, `comment.create`, `comment.edit` and `comment.delete`; any other name
 * is `unknown_mutation`. Two people use it: ANA, whose copy is under test, and BEN, who edits on the server directly.
 */
import {
  type MutationResultEntry,
  type PullRequest,
  type PullResponse,
  type PushRequest,
  pullRequestSchema,
  pushRequestSchema,
  type SyncChange,
  type SyncEntity,
  type SyncRow,
  syncEntities,
} from '@thrustq/shared';
import { ANA, BEN, id, rows, WEB } from '../local-db/testing';

export { ANA, BEN };

/** A project only some people see: the tests toggle whether ANA does. */
export const SEC = id('c2');

type Row = Record<string, unknown> & { id: string };
type Rejected = Extract<MutationResultEntry, { status: 'rejected' }>;
type Stored = Exclude<MutationResultEntry, { status: 'error' }>;

class Rejection extends Error {
  constructor(
    readonly code: Rejected['code'],
    readonly details?: Rejected['details'],
  ) {
    super(code);
  }
}

type LogEntry = { seq: number; entity: SyncEntity; id: string; op: 'upsert' | 'delete'; projectId: string | null };

const emptyTables = () =>
  Object.fromEntries(syncEntities.map((entity) => [entity, new Map<string, Row>()])) as Record<
    SyncEntity,
    Map<string, Row>
  >;

export class ModelServer {
  private readonly tables = emptyTables();
  private readonly log: LogEntry[] = [];
  private readonly results = new Map<string, Stored>();
  private readonly deletedComments = new Map<string, string>();
  private readonly nextNumber = new Map<string, number>();
  private readonly hidden = new Set<string>();
  private serial = 0x1000;
  private clock = Date.UTC(2026, 11, 8, 9, 0, 0);
  lastSeq = 0;
  /** The next push answers `error` (nothing stored) for the first mutation it would run, this many times. */
  failNext = 0;
  /** How many times each mutation ran (a replay answered from the stored result does not count). */
  readonly runs = new Map<string, number>();
  /** Every push and pull request received, in order. */
  readonly pushRequests: PushRequest[] = [];
  readonly pullRequests: PullRequest[] = [];

  constructor() {
    this.put('workspace', { ...rows.workspace() }, null, false);
    for (const [projectId, prefix] of [
      [WEB, 'WEB'],
      [SEC, 'SEC'],
    ] as const) {
      this.put('project', { ...rows.project(projectId, prefix) }, projectId, false);
      this.nextNumber.set(projectId, 1);
    }
  }

  // --- What ANA may see ---

  /** Whether ANA sees the private project. Changing it is what an owner's access change does: no change is logged. */
  setVisible(projectId: string, visible: boolean): void {
    if (visible) this.hidden.delete(projectId);
    else this.hidden.add(projectId);
  }

  private visibleProjects(): string[] {
    return [...this.tables.project.keys()].filter((projectId) => !this.hidden.has(projectId));
  }

  /** The project a row is scoped to, or null for workspace rows. */
  private projectOf(entity: SyncEntity, row: Row): string | null {
    if (entity === 'workspace') return null;
    if (entity === 'project') return row.id;
    if (entity === 'issue') return row.project_id as string;
    const issueId = row.issue_id as string | undefined;
    return issueId ? ((this.tables.issue.get(issueId)?.project_id as string | undefined) ?? null) : null;
  }

  /** Every row ANA may see, by entity: what a fully synced copy must equal. */
  visibleRows(): Map<SyncEntity, Map<string, Row>> {
    const visible = new Set(this.visibleProjects());
    const out = new Map<SyncEntity, Map<string, Row>>();
    for (const entity of syncEntities) {
      const kept = new Map<string, Row>();
      for (const [rowId, row] of this.tables[entity]) {
        const projectId = this.projectOf(entity, row);
        if (projectId === null || visible.has(projectId)) kept.set(rowId, row);
      }
      out.set(entity, kept);
    }
    return out;
  }

  // --- Writing ---

  private tick(): string {
    this.clock += 1000;
    return new Date(this.clock).toISOString();
  }

  private serverId(): string {
    return id((this.serial++).toString(16));
  }

  /** Writes a row and logs it: one `seq` per write, as the change writer does. */
  private put(entity: SyncEntity, row: Row, projectId: string | null, log = true): void {
    this.tables[entity].set(row.id, row);
    if (log) this.record(entity, row.id, 'upsert', projectId);
  }

  private remove(entity: SyncEntity, rowId: string, projectId: string | null): void {
    this.tables[entity].delete(rowId);
    this.record(entity, rowId, 'delete', projectId);
  }

  private record(entity: SyncEntity, rowId: string, op: 'upsert' | 'delete', projectId: string | null): void {
    this.log.push({ seq: ++this.lastSeq, entity, id: rowId, op, projectId });
  }

  private activity(actor: string, issueId: string, kind: string, data: Record<string, unknown>, commentId?: string) {
    const event = rows.event(this.serverId(), issueId);
    this.put(
      'activity_event',
      { ...event, actor_id: actor, kind, data, comment_id: commentId ?? null, created_at: this.tick() },
      this.projectOf('activity_event', event),
    );
  }

  private visibleIssue(actor: string, issueId: string): Row {
    const issue = this.tables.issue.get(issueId);
    // BEN sees everything; ANA only the projects she may see.
    if (!issue || (actor === ANA && this.hidden.has(issue.project_id as string))) throw new Rejection('not_found');
    return issue;
  }

  private setField(actor: string, issueId: string, field: string, value: unknown, kind: string): void {
    const issue = this.visibleIssue(actor, issueId);
    if (issue[field] === value) return;
    const from = issue[field];
    this.put('issue', { ...issue, [field]: value, updated_at: this.tick() }, issue.project_id as string);
    this.activity(actor, issueId, kind, { from, to: value });
  }

  /** Runs one mutation as `actor`. Throws `Rejection`; returns the result of an applied one. */
  private run(actor: string, name: string, args: Record<string, unknown>): Record<string, unknown> {
    switch (name) {
      case 'issue.create': {
        const projectId = args.project_id as string;
        if (!this.tables.project.has(projectId) || (actor === ANA && this.hidden.has(projectId))) {
          throw new Rejection('not_found');
        }
        if (this.tables.issue.has(args.id as string)) throw new Rejection('id_conflict');
        const number = this.nextNumber.get(projectId) ?? 1;
        this.nextNumber.set(projectId, number + 1);
        const at = this.tick();
        const created: Row = {
          ...rows.issue(args.id as string, projectId, number),
          title: args.title as string,
          description: (args.description as string | undefined) ?? '',
          status: (args.status as SyncRow<'issue'>['status'] | undefined) ?? 'backlog',
          priority: (args.priority as SyncRow<'issue'>['priority'] | undefined) ?? 'none',
          creator_id: actor,
          created_at: at,
          updated_at: at,
        };
        this.put('issue', created, projectId);
        this.put(
          'issue_alias',
          { ...rows.alias(this.serverId(), created.id, projectId, number), created_at: at },
          projectId,
        );
        this.activity(actor, created.id, 'issue_created', {});
        return { number };
      }
      case 'issue.set_title':
        this.setField(actor, args.issue_id as string, 'title', args.title, 'title_changed');
        return {};
      case 'issue.set_status':
        this.setField(actor, args.issue_id as string, 'status', args.status, 'status_changed');
        return {};
      case 'issue.set_priority':
        this.setField(actor, args.issue_id as string, 'priority', args.priority, 'priority_changed');
        return {};
      case 'issue.set_description': {
        const issue = this.visibleIssue(actor, args.issue_id as string);
        const version = issue.description_version as number;
        if (args.base_version !== version) throw new Rejection('description_conflict', { current_version: version });
        if (issue.description === args.description) return { description_version: version };
        this.put(
          'issue',
          { ...issue, description: args.description, description_version: version + 1, updated_at: this.tick() },
          issue.project_id as string,
        );
        this.activity(actor, issue.id, 'description_changed', { version: version + 1 });
        return { description_version: version + 1 };
      }
      case 'comment.create': {
        const issue = this.visibleIssue(actor, args.issue_id as string);
        if (this.tables.comment.has(args.id as string)) throw new Rejection('id_conflict');
        const created = {
          ...rows.comment(args.id as string, issue.id),
          author_id: actor,
          body: args.body,
          created_at: this.tick(),
        };
        this.put('comment', created, issue.project_id as string);
        this.activity(actor, issue.id, 'comment_created', {}, created.id);
        return {};
      }
      case 'comment.edit': {
        const commentId = args.comment_id as string;
        const comment = this.tables.comment.get(commentId);
        if (!comment) throw new Rejection(this.deletedComments.has(commentId) ? 'comment_deleted' : 'not_found');
        const issue = this.visibleIssue(actor, comment.issue_id as string);
        if (comment.author_id !== actor) throw new Rejection('forbidden');
        if (comment.body === args.body) return {};
        this.put('comment', { ...comment, body: args.body, edited_at: this.tick() }, issue.project_id as string);
        this.activity(actor, issue.id, 'comment_edited', {}, commentId);
        return {};
      }
      case 'comment.delete': {
        const commentId = args.comment_id as string;
        const comment = this.tables.comment.get(commentId);
        if (!comment) {
          if (this.deletedComments.get(commentId) === actor) return {};
          throw new Rejection(this.deletedComments.has(commentId) ? 'forbidden' : 'not_found');
        }
        const issue = this.visibleIssue(actor, comment.issue_id as string);
        if (comment.author_id !== actor) throw new Rejection('forbidden');
        this.deletedComments.set(commentId, actor);
        this.remove('comment', commentId, issue.project_id as string);
        this.activity(actor, issue.id, 'comment_deleted', {}, commentId);
        return {};
      }
      default:
        throw new Rejection('unknown_mutation');
    }
  }

  /** The current `description_version` of an issue, for an edit by someone else that is not meant to conflict. */
  descriptionVersion(issueId: string): number {
    return (this.tables.issue.get(issueId)?.description_version as number | undefined) ?? 0;
  }

  /** BEN (or anyone but the client under test) makes a change on the server, outside any push. */
  edit(name: string, args: Record<string, unknown>, actor: string = BEN): Record<string, unknown> {
    return this.run(actor, name, args);
  }

  // --- The endpoints ---

  /** `POST /api/sync/push` for ANA: the batch semantics of the protocol. */
  push(body: unknown): { type: 'results'; results: MutationResultEntry[] } {
    const request = pushRequestSchema.parse(body);
    this.pushRequests.push(request);
    const results: MutationResultEntry[] = [];
    for (const { mutation_id, name, args } of request.mutations) {
      const key = `${request.client_id}:${mutation_id}`;
      const replay = this.results.get(key);
      if (replay) {
        results.push(replay);
        continue;
      }
      if (this.failNext > 0) {
        this.failNext--;
        results.push({ mutation_id, status: 'error', code: 'internal_error', message: 'Something went wrong' });
        break;
      }
      this.runs.set(mutation_id, (this.runs.get(mutation_id) ?? 0) + 1);
      let result: Stored;
      // A rejection undoes what the mutation wrote: nothing writes before it can reject here, so there is nothing to undo.
      try {
        result = { mutation_id, status: 'applied', result: this.run(ANA, name, args as Record<string, unknown>) };
      } catch (error) {
        if (!(error instanceof Rejection)) throw error;
        result = {
          mutation_id,
          status: 'rejected',
          code: error.code,
          message: error.code,
          ...(error.details ? { details: error.details } : {}),
        };
      }
      this.results.set(key, result);
      results.push(result);
    }
    return { type: 'results', results };
  }

  /** `POST /api/sync/pull` for ANA (sync-protocol.md, What the server does on pull). */
  pull(body: unknown): PullResponse {
    const request = pullRequestSchema.parse(body);
    this.pullRequests.push(request);
    const { cursor, held } = request;
    const after = cursor === null ? null : /^(0|[1-9][0-9]*)$/.test(cursor) ? Number(cursor) : Number.NaN;
    if (Number.isNaN(after)) return { type: 'reset', reason: 'cursor_invalid' };
    if (after !== null && after > this.lastSeq) return { type: 'reset', reason: 'cursor_ahead' };

    const visible = new Set(this.visibleProjects());
    const purge = { teams: [], projects: held.projects.filter((projectId) => !visible.has(projectId)) };
    const bootstrap = {
      workspace: after === null,
      teams: [],
      projects: [...visible].filter((projectId) => !held.projects.includes(projectId)),
    };
    const inBootstrap = (projectId: string | null) => projectId !== null && bootstrap.projects.includes(projectId);

    // The last change of each row in the window.
    const last = new Map<string, LogEntry>();
    for (const entry of this.log) {
      if (after !== null && entry.seq > after) last.set(`${entry.entity} ${entry.id}`, entry);
    }
    const incremental: SyncChange[] = [];
    for (const entry of [...last.values()].sort((a, b) => a.seq - b.seq)) {
      const row = this.tables[entry.entity].get(entry.id);
      const scope = row ? this.projectOf(entry.entity, row) : entry.projectId;
      // A scope the person can't see sends nothing: the purge (or never having had it) takes care of it.
      if (scope !== null && !visible.has(scope)) continue;
      if (entry.op === 'delete' || !row) incremental.push({ entity: entry.entity, id: entry.id, op: 'delete' });
      else if (!inBootstrap(scope)) {
        incremental.push({ entity: entry.entity, id: entry.id, op: 'upsert', row } as SyncChange);
      }
    }
    // The snapshot of the scopes the copy gets for the first time.
    const snapshot: SyncChange[] = [];
    for (const entity of syncEntities) {
      for (const [rowId, row] of [...this.tables[entity]].sort(([a], [b]) => (a < b ? -1 : 1))) {
        const scope = this.projectOf(entity, row);
        const wanted = scope === null ? bootstrap.workspace : visible.has(scope) && inBootstrap(scope);
        if (wanted) snapshot.push({ entity, id: rowId, op: 'upsert', row } as SyncChange);
      }
    }
    const sent = new Set(snapshot.map((change) => `${change.entity} ${change.id}`));
    const changes = [...incremental.filter((change) => !sent.has(`${change.entity} ${change.id}`)), ...snapshot];
    return { type: 'changes', cursor: String(this.lastSeq), purge, bootstrap, changes };
  }
}
