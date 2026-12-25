import { Inject, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import {
  type AddIssueRelationBody,
  type Comment,
  type CreateCommentBody,
  type CreateIssueBody,
  type CreateLabelBody,
  type CreateTeamStatusBody,
  ISSUE_API_WRITES_PER_MINUTE,
  type Issue,
  issueRelationKeyFromSide,
  type LabelRef,
  type MutationName,
  type MutationResultEntry,
  type PushRequest,
  type ReactionList,
  SYNC_PROTOCOL_VERSION,
  type TeamStatusRef,
  type UpdateIssueBody,
  type WorkspaceTeamParams,
} from '@thrustq/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { RequestUser } from '../actor/actor-resolver.js';
import { CreatedEarlierException, IdempotencyKeyReusedException, noteRefusedWrite } from '../common/errors.js';
import { CONFIG, type Config } from '../config/config.js';
import { Database, type Transaction } from '../database/database.js';
import { activityEvent, clientMutationResult, comment, issue, label, project, teamStatus } from '../database/schema.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import { type RateLimit, RateLimiter } from '../rate-limit/rate-limiter.js';
import { PushService } from '../sync/push.service.js';
import {
  apiClientId,
  deriveSpareRowKey,
  type Fingerprint,
  fingerprint,
  formerApiClientId,
  RequestIds,
} from './idempotency.js';
import { IssueReader } from './issue-reader.service.js';
import { rejectionToError } from './rejections.js';

/** What every write answers: the value, and whether it is the stored answer of an earlier request with the same key. */
export interface Written<T> {
  readonly value: T;
  readonly replayed: boolean;
}

/** What a create makes: the mutation that makes it, and which row's id comes from the key. */
interface Made {
  readonly part: 'issue.create' | 'comment.create' | 'label.create' | 'team_status.create';
  readonly row: 'issue' | 'comment' | 'label' | 'team_status';
}

/** The second run of a create, with the spare id, is a mutation of its own: the first one's refusal is stored. */
const spare = (part: Made['part']): string => `${part}:spare`;

/** Whether the mutation was refused because a row has the id it was to create. */
const idTaken = ({ entry }: { entry: MutationResultEntry }): boolean =>
  entry.status === 'rejected' && entry.code === 'id_conflict';

/** Takes the request's `Idempotency-Key` in the transaction of a mutation, or refuses it (`claim`). */
type Claim = ((tx: Transaction) => Promise<void>) | undefined;

/** Writes one API token may make: per token, over every write route (#405: "per-token rate limit for writes"). */
export const API_WRITE_LIMIT: RateLimit = {
  name: 'api_write:token',
  limit: ISSUE_API_WRITES_PER_MINUTE,
  windowSeconds: 60,
};

/**
 * `PATCH /api/issues/{idOrKey}`: the fields of the body, in this order, each the one mutation of the registry that
 * sets it. `args` is what the mutation takes besides `issue_id`.
 */
const FIELDS: readonly {
  readonly field: keyof UpdateIssueBody;
  readonly name: MutationName;
  readonly args: (body: UpdateIssueBody) => Record<string, unknown>;
}[] = [
  { field: 'title', name: 'issue.set_title', args: (b) => ({ title: b.title }) },
  {
    field: 'description',
    name: 'issue.set_description',
    args: (b) => ({ description: b.description, base_version: b.description_version }),
  },
  { field: 'status', name: 'issue.set_status', args: (b) => ({ status: b.status }) },
  // Never with `status` (the body's schema). The status's own category applies, so the one sent here is not read: an
  // unknown `status_id` is refused.
  { field: 'status_id', name: 'issue.set_status', args: (b) => ({ status: 'backlog', status_id: b.status_id }) },
  { field: 'priority', name: 'issue.set_priority', args: (b) => ({ priority: b.priority }) },
  { field: 'assignee_id', name: 'issue.set_assignee', args: (b) => ({ assignee_id: b.assignee_id }) },
  { field: 'due_date', name: 'issue.set_due_date', args: (b) => ({ due_date: b.due_date }) },
  { field: 'parent_id', name: 'issue.set_parent', args: (b) => ({ parent_id: b.parent_id }) },
  { field: 'cycle_id', name: 'issue.set_cycle', args: (b) => ({ cycle_id: b.cycle_id }) },
  { field: 'estimate', name: 'issue.set_estimate', args: (b) => ({ estimate: b.estimate }) },
  { field: 'milestone_id', name: 'issue.set_milestone', args: (b) => ({ milestone_id: b.milestone_id }) },
  // After `status`: only an issue in triage is snoozed.
  { field: 'snoozed_until', name: 'issue.snooze', args: (b) => ({ until: b.snoozed_until }) },
];

/** One mutation of a request of the resource API (#713). */
export interface Step {
  readonly name: MutationName;
  readonly args: Record<string, unknown>;
  /** Which part of the request it is, when the name alone does not say (several issues of one duplicate). */
  readonly part?: string;
}

/**
 * The writes of the issue endpoints (#405). Every one is a mutation of the registry run by `PushService`, the same code
 * the web app's pushes run: shared validation, the permission rule, visibility, the change log, Activity and the
 * "new" marker are the mutation's, never repeated here. This only turns a request into mutations and a rejection into
 * an HTTP error.
 *
 * One mutation per transaction and per call, never several handlers in one transaction (the change log's counter lock
 * and the handlers' lock order are written for one). So a `PATCH` of several fields is applied field by field and stops
 * at the first rejection: the fields before it stay changed, and the answer says which were changed and which failed.
 *
 * A request with an `Idempotency-Key` claims the key for its target and body in the transaction of its mutations
 * (`claim`): the same key for another request is a 422 and writes nothing, and a request that failed before anything
 * was stored leaves the key free.
 */
@Injectable()
export class IssueWriter {
  private readonly spareRowKey: Buffer;

  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
    private readonly pushes: PushService,
    private readonly limiter: RateLimiter,
    private readonly reader: IssueReader,
    @Inject(CONFIG) config: Config,
  ) {
    this.spareRowKey = deriveSpareRowKey(config);
  }

  /** `POST /api/workspaces/{workspaceId}/issues`: `issue.create`. */
  async create(
    user: RequestUser,
    workspaceId: string,
    body: CreateIssueBody,
    key: string | undefined,
  ): Promise<Written<Issue>> {
    await this.limit(user);
    const actor: Actor = { userId: user.userId, workspaceId };
    await this.permissions.assertMember(this.database.db, actor);
    const projectId = await this.projectFor(actor, body);
    const ids = new RequestIds(user.userId, key);
    const args = {
      project_id: projectId,
      title: body.title,
      description: body.description,
      status: body.status,
      status_id: body.status_id,
      priority: body.priority,
      assignee_id: body.assignee_id,
      label_ids: body.label_ids,
      due_date: body.due_date,
      parent_id: body.parent_id,
      cycle_id: body.cycle_id,
      estimate: body.estimate,
      milestone_id: body.milestone_id,
    };
    // A label list is a set: its order does not make another request.
    const print = fingerprint(['issue.create', workspaceId], {
      ...body,
      label_ids: body.label_ids && [...body.label_ids].sort(),
    });
    const made: Made = { part: 'issue.create', row: 'issue' };
    const { id, replayed } = await this.make(user, workspaceId, ids, made, args, print);
    return { value: await this.reader.issueNow(user.userId, id, workspaceId), replayed };
  }

  /** `POST /api/workspaces/{workspaceId}/labels`: `label.create`. Any current member may make a label (D22). */
  async createLabel(
    user: RequestUser,
    workspaceId: string,
    body: CreateLabelBody,
    key: string | undefined,
  ): Promise<Written<LabelRef>> {
    await this.limit(user);
    await this.permissions.assertMember(this.database.db, { userId: user.userId, workspaceId });
    const ids = new RequestIds(user.userId, key);
    const print = fingerprint(['label.create', workspaceId], body);
    const made: Made = { part: 'label.create', row: 'label' };
    const { id, replayed } = await this.make(user, workspaceId, ids, made, { ...body }, print);
    const [row] = await this.database.db
      .select({ id: label.id, name: label.name, color: label.color })
      .from(label)
      .where(and(eq(label.id, id), eq(label.workspaceId, workspaceId)));
    if (!row) throw new InternalServerErrorException('Something went wrong');
    return { value: row, replayed };
  }

  /**
   * `POST /api/workspaces/{workspaceId}/teams/{teamId}/statuses` (#776): `team_status.create`, whose own check lets
   * only owners and admins of a team they see through.
   */
  async createTeamStatus(
    user: RequestUser,
    { workspaceId, teamId }: WorkspaceTeamParams,
    body: CreateTeamStatusBody,
    key: string | undefined,
  ): Promise<Written<TeamStatusRef>> {
    await this.limit(user);
    await this.permissions.assertMember(this.database.db, { userId: user.userId, workspaceId });
    const ids = new RequestIds(user.userId, key);
    const print = fingerprint(['team_status.create', workspaceId, teamId], body);
    const made: Made = { part: 'team_status.create', row: 'team_status' };
    const { id, replayed } = await this.make(user, workspaceId, ids, made, { ...body, team_id: teamId }, print);
    // A repeated request is answered from what is stored: the team is checked as it is now.
    await this.permissions.assertCanSeeTeam(this.database.db, { userId: user.userId, workspaceId }, teamId);
    const [row] = await this.database.db
      .select({
        id: teamStatus.id,
        team_id: teamStatus.teamId,
        category: teamStatus.category,
        name: teamStatus.name,
        color: teamStatus.color,
      })
      .from(teamStatus)
      .where(and(eq(teamStatus.id, id), eq(teamStatus.workspaceId, workspaceId)));
    // Deleted since it was made.
    if (!row) throw new NotFoundException();
    return { value: row, replayed };
  }

  /** `PATCH /api/issues/{idOrKey}`. */
  async update(
    user: RequestUser,
    reference: string,
    workspaceId: string | undefined,
    body: UpdateIssueBody,
    key: string | undefined,
  ): Promise<Written<Issue>> {
    await this.limit(user);
    const found = await this.reader.locate(user.userId, reference, workspaceId);
    const ids = new RequestIds(user.userId, key);
    const claim = this.claim(user, ids, fingerprint(['issue.update', found.id], body));
    let replayed = true;
    const applied: string[] = [];
    for (const { field, name, args } of FIELDS) {
      if (body[field] === undefined) continue;
      try {
        const mutation = { issue_id: found.id, ...args(body) };
        const again = await this.run(user, found.workspaceId, ids, name, name, mutation, claim);
        replayed = replayed && again;
      } catch (error) {
        // A reused key refuses the request as a whole, before any field.
        if (error instanceof Error && !(error instanceof IdempotencyKeyReusedException)) {
          noteRefusedWrite(error, { applied_fields: applied, failed_field: field });
        }
        throw error;
      }
      applied.push(field);
    }
    try {
      return { value: await this.reader.issueNow(user.userId, found.id, found.workspaceId), replayed };
    } catch (error) {
      // Every field is changed, only reading the answer failed: the error still says so.
      if (error instanceof Error) noteRefusedWrite(error, { applied_fields: applied });
      throw error;
    }
  }

  /**
   * A write of the resource API (#713): the mutations of one request, in order, with the write limit of a token, the
   * claim of an `Idempotency-Key` for `print` and the errors of the issue writes. `steps` gets the request's ids, so
   * a create is the same row on every retry. The first refused step stops the request; the steps before it stay done.
   */
  async mutate(
    user: RequestUser,
    workspaceId: string,
    key: string | undefined,
    print: Fingerprint,
    steps: (ids: RequestIds) => readonly Step[] | Promise<readonly Step[]>,
  ): Promise<{ replayed: boolean }> {
    await this.limit(user);
    const ids = new RequestIds(user.userId, key);
    const claim = this.claim(user, ids, print);
    let replayed = true;
    const applied: string[] = [];
    for (const { name, args, part = name } of await steps(ids)) {
      try {
        const again = await this.run(user, workspaceId, ids, part, name, args, claim);
        replayed = replayed && again;
      } catch (error) {
        if (applied.length > 0 && error instanceof Error && !(error instanceof IdempotencyKeyReusedException)) {
          noteRefusedWrite(error, { applied_fields: applied, failed_field: name });
        }
        throw error;
      }
      applied.push(name);
    }
    return { replayed };
  }

  /**
   * Whether an earlier request with this key and `print` already applied the mutation `part`: a `DELETE` sent again,
   * whose target is no longer there to be found.
   */
  async wasApplied(user: RequestUser, key: string | undefined, part: string, print: Fingerprint): Promise<boolean> {
    if (key === undefined) return false;
    const ids = new RequestIds(user.userId, key);
    const rows = await this.database.db
      .select({
        mutationId: clientMutationResult.mutationId,
        outcome: clientMutationResult.outcome,
        result: clientMutationResult.result,
      })
      .from(clientMutationResult)
      .where(
        and(
          eq(clientMutationResult.clientId, apiClientId(user.userId)),
          inArray(clientMutationResult.mutationId, [ids.claim(), ids.mutation(part)]),
        ),
      );
    const claimed = rows.find((row) => row.mutationId === ids.claim())?.result;
    return (
      claimed?.target === print.target &&
      claimed.body === print.body &&
      rows.some((row) => row.mutationId === ids.mutation(part) && row.outcome === 'applied')
    );
  }

  /** `POST /api/issues/{idOrKey}/labels`: `issue.add_label`. */
  async addLabel(
    user: RequestUser,
    reference: string,
    workspaceId: string | undefined,
    labelId: string,
    key: string | undefined,
  ): Promise<Written<Issue>> {
    return this.label(user, reference, workspaceId, labelId, key, 'issue.add_label');
  }

  /** `DELETE /api/issues/{idOrKey}/labels/{labelId}`: `issue.remove_label`. */
  async removeLabel(
    user: RequestUser,
    reference: string,
    workspaceId: string | undefined,
    labelId: string,
    key: string | undefined,
  ): Promise<Written<Issue>> {
    return this.label(user, reference, workspaceId, labelId, key, 'issue.remove_label');
  }

  /** `POST /api/issues/{idOrKey}/comments`: `comment.create`. */
  async comment(
    user: RequestUser,
    reference: string,
    workspaceId: string | undefined,
    { body: text, parent_id: parentId }: CreateCommentBody,
    key: string | undefined,
  ): Promise<Written<Comment>> {
    await this.limit(user);
    const found = await this.reader.locate(user.userId, reference, workspaceId);
    const ids = new RequestIds(user.userId, key);
    // Without a parent the arguments are what they were before threads, so a key claimed then still fits.
    const reply = parentId ? { body: text, parent_id: parentId } : { body: text };
    const print = fingerprint(['comment.create', found.id], reply);
    const made: Made = { part: 'comment.create', row: 'comment' };
    const args = { issue_id: found.id, ...reply };
    const { id, replayed } = await this.make(user, found.workspaceId, ids, made, args, print);
    return { value: await this.reader.commentNow(user.userId, found.workspaceId, id), replayed };
  }

  /**
   * `PUT` and `DELETE /api/issues/{idOrKey}/comments/{commentId}/resolution`: `comment.set_resolved`. A comment that is
   * not on this issue is a 404; a deleted one of it is the mutation's `409`.
   */
  async setResolved(
    user: RequestUser,
    reference: string,
    workspaceId: string | undefined,
    commentId: string,
    resolved: boolean,
    key: string | undefined,
  ): Promise<Written<Comment>> {
    await this.limit(user);
    const found = await this.reader.locate(user.userId, reference, workspaceId);
    if (!(await this.reader.isCommentOf(found.id, commentId))) throw new NotFoundException();
    const ids = new RequestIds(user.userId, key);
    const part = 'comment.set_resolved';
    const claim = this.claim(user, ids, fingerprint([part, found.id, commentId], { resolved }));
    const args = { comment_id: commentId, resolved };
    const replayed = await this.run(user, found.workspaceId, ids, part, part, args, claim);
    return { value: await this.reader.commentNow(user.userId, found.workspaceId, commentId), replayed };
  }

  /**
   * `PUT` and `DELETE /api/issues/{idOrKey}/reactions/{emoji}`: `reaction.add` and `reaction.remove` of the caller's own
   * reaction, on the description or on the comment named. Both are fine to repeat.
   */
  async react(
    user: RequestUser,
    reference: string,
    workspaceId: string | undefined,
    { commentId, emoji, add }: { commentId: string | null; emoji: string; add: boolean },
    key: string | undefined,
  ): Promise<Written<ReactionList>> {
    await this.limit(user);
    const found = await this.reader.locate(user.userId, reference, workspaceId);
    if (commentId !== null && !(await this.reader.isCommentOf(found.id, commentId))) throw new NotFoundException();
    const ids = new RequestIds(user.userId, key);
    const part = add ? 'reaction.add' : 'reaction.remove';
    const claim = this.claim(user, ids, fingerprint([part, found.id, commentId ?? ''], { emoji }));
    const args = {
      ...(add && { id: ids.row('reaction') }),
      issue_id: found.id,
      ...(commentId !== null && { comment_id: commentId }),
      emoji,
    };
    const replayed = await this.run(user, found.workspaceId, ids, part, part, args, claim);
    return { value: { reactions: await this.reader.reactionsNow(found, commentId) }, replayed };
  }

  /**
   * `POST /api/issues/{idOrKey}/relations`: `issue_relation.add`. The other issue is looked up as the caller, so one they
   * can't see is a 404 like one that does not exist, and it must be in the same workspace.
   */
  async addRelation(
    user: RequestUser,
    reference: string,
    workspaceId: string | undefined,
    body: AddIssueRelationBody,
    key: string | undefined,
  ): Promise<Written<Issue>> {
    await this.limit(user);
    const found = await this.reader.locate(user.userId, reference, workspaceId);
    const other = await this.reader.locate(user.userId, body.related_issue, found.workspaceId);
    const ids = new RequestIds(user.userId, key);
    const print = fingerprint(['issue_relation.add', found.id], { type: body.type, related_issue: other.id });
    const claim = this.claim(user, ids, print);
    const args = { ...issueRelationKeyFromSide(body.type, found.id, other.id) };
    const part = 'issue_relation.add';
    const replayed = await this.run(user, found.workspaceId, ids, part, part, args, claim);
    return { value: await this.reader.issueNow(user.userId, found.id, found.workspaceId), replayed };
  }

  /**
   * `DELETE /api/issues/{idOrKey}/relations/{relationId}`: `issue_relation.remove`. A relation that is not on this
   * issue, or whose other issue the caller can't see, is a 404. A retry with the key of a delete that went through
   * gets its stored answer: the relation is gone by then, so it is not looked up again.
   */
  async removeRelation(
    user: RequestUser,
    reference: string,
    workspaceId: string | undefined,
    relationId: string,
    key: string | undefined,
  ): Promise<Written<Issue>> {
    await this.limit(user);
    const found = await this.reader.locate(user.userId, reference, workspaceId);
    const ids = new RequestIds(user.userId, key);
    const part = 'issue_relation.remove';
    const claim = this.claim(user, ids, fingerprint([part, found.id, relationId.toLowerCase()]));
    let args: Record<string, unknown> = {};
    if (!(await this.wasRun(user, ids, part))) {
      const relation = await this.reader.relationOf(user.userId, found, relationId);
      if (!relation) throw new NotFoundException();
      args = { ...relation };
    }
    const replayed = await this.run(user, found.workspaceId, ids, part, 'issue_relation.remove', args, claim);
    return { value: await this.reader.issueNow(user.userId, found.id, found.workspaceId), replayed };
  }

  private async label(
    user: RequestUser,
    reference: string,
    workspaceId: string | undefined,
    labelId: string,
    key: string | undefined,
    name: 'issue.add_label' | 'issue.remove_label',
  ): Promise<Written<Issue>> {
    await this.limit(user);
    const found = await this.reader.locate(user.userId, reference, workspaceId);
    const ids = new RequestIds(user.userId, key);
    const claim = this.claim(user, ids, fingerprint([name, found.id, labelId.toLowerCase()]));
    const args = { issue_id: found.id, label_id: labelId };
    const replayed = await this.run(user, found.workspaceId, ids, name, name, args, claim);
    return { value: await this.reader.issueNow(user.userId, found.id, found.workspaceId), replayed };
  }

  /**
   * The project of a new issue: the one named, the Triage project of the team named, or the parent's project. Each is
   * looked up as the caller (`findVisible…`), so a project, team or issue they can't see is a 404 as if it were missing.
   */
  private async projectFor(actor: Actor, body: CreateIssueBody): Promise<string> {
    const client = this.database.db;
    if (body.project_id !== undefined) return body.project_id;
    if (body.team_id !== undefined) {
      const team = await this.permissions.findVisibleTeam(client, actor, body.team_id);
      if (!team) throw new NotFoundException();
      return team.defaultProjectId;
    }
    const parent = body.parent_id ? await this.permissions.findVisibleIssue(client, actor, body.parent_id) : null;
    if (!parent) throw new NotFoundException();
    return parent.projectId;
  }

  /** The write limit of a token. A session (the browser) is not counted: its writes go through push. */
  private async limit(user: RequestUser): Promise<void> {
    if (user.credential?.kind === 'api_token') await this.limiter.enforce(API_WRITE_LIMIT, user.credential.id);
  }

  /**
   * Runs a create, with the id the key gives its row. When a row of someone else holds that id, it runs again with the
   * spare one (idempotency.ts). The person's own row at either id stays `id_conflict` (`isOwnRow`): an earlier request
   * with this key made it, and its stored result is gone. The answer names an issue or comment at the spare id, which
   * the client can't work out.
   */
  private async make(
    user: RequestUser,
    workspaceId: string,
    ids: RequestIds,
    made: Made,
    args: Record<string, unknown>,
    print: Fingerprint,
  ): Promise<{ id: string; replayed: boolean }> {
    const { part, row } = made;
    const id = ids.row(row);
    const claim = this.claim(user, ids, print, made);
    const first = await this.send(user, workspaceId, ids, part, part, { id, ...args }, claim);
    if (!idTaken(first) || ids.key === undefined || (await this.isOwnRow(user.userId, workspaceId, row, id))) {
      return { id, replayed: this.settle(first) };
    }
    const other = ids.spareRow(this.spareRowKey, row);
    const second = await this.send(user, workspaceId, ids, spare(part), part, { id: other, ...args }, claim);
    const named = row === 'issue' || row === 'comment';
    const mine = named && idTaken(second) && (await this.isOwnRow(user.userId, workspaceId, row, other));
    if (mine && (await this.isInWorkspace(workspaceId, row, other))) throw this.createdEarlier(second, other);
    return { id: other, replayed: this.settle(second) };
  }

  /**
   * Whether the issue, or the issue of the comment, is in the workspace written to. One the person made in another
   * workspace is not named.
   */
  private async isInWorkspace(workspaceId: string, row: Made['row'], id: string): Promise<boolean> {
    const db = this.database.db;
    let issueId = id;
    if (row === 'comment') {
      const [live] = await db.select({ issueId: comment.issueId }).from(comment).where(eq(comment.id, id));
      const [gone] = live
        ? [live]
        : await db
            .select({ issueId: activityEvent.issueId })
            .from(activityEvent)
            .where(eq(activityEvent.commentId, id))
            .limit(1);
      if (!gone) return false;
      issueId = gone.issueId;
    }
    const [found] = await db
      .select({ workspaceId: project.workspaceId })
      .from(issue)
      .innerJoin(project, eq(project.id, issue.projectId))
      .where(eq(issue.id, issueId));
    return found?.workspaceId === workspaceId;
  }

  /** The `id_conflict` of a create whose row, at the spare id, is the person's own: it names that row. */
  private createdEarlier({ entry, stored }: { entry: MutationResultEntry; stored: boolean }, id: string): Error {
    const message = entry.status === 'rejected' ? entry.message : 'This id is already in use';
    return noteRefusedWrite(new CreatedEarlierException(message, id), { replayed: stored });
  }

  /**
   * Whether the row with this id counts as the person's own: they made it. A label or a team's status has no maker, so
   * every one of the workspace counts. A create sent again after its stored result is gone is then a conflict, also when the label was
   * renamed since.
   */
  private async isOwnRow(userId: string, workspaceId: string, row: Made['row'], id: string): Promise<boolean> {
    const db = this.database.db;
    if (row === 'label') {
      const [found] = await db
        .select({ id: label.id })
        .from(label)
        .where(and(eq(label.id, id), eq(label.workspaceId, workspaceId)));
      return found !== undefined;
    }
    if (row === 'team_status') {
      const [found] = await db
        .select({ id: teamStatus.id })
        .from(teamStatus)
        .where(and(eq(teamStatus.id, id), eq(teamStatus.workspaceId, workspaceId)));
      return found !== undefined;
    }
    if (row === 'issue') {
      const [found] = await db.select({ by: issue.creatorId }).from(issue).where(eq(issue.id, id));
      return found?.by === userId;
    }
    const [found] = await db.select({ by: comment.authorId }).from(comment).where(eq(comment.id, id));
    if (found) return found.by === userId;
    // A deleted comment leaves its id in its Activity, and only its author deletes one.
    const [deleted] = await db
      .select({ by: activityEvent.actorId })
      .from(activityEvent)
      .where(and(eq(activityEvent.commentId, id), eq(activityEvent.kind, 'comment_deleted')));
    return deleted?.by === userId;
  }

  /**
   * Keeps one `Idempotency-Key` for one request (#581). The first request with a key stores its fingerprint, next to
   * the mutation results and for as long as them; the same key with another target or body is a 422, before anything is
   * written. The row is written in the mutation's own transaction: a mutation that fails and stores nothing (a 5xx)
   * takes the claim back with it. The insert is atomic and waits for an uncommitted row with the same key, so two
   * different requests racing on one key can't both run.
   *
   * `made` is what a create makes: a 422 names it when the first request had the same target and was applied, so a
   * client that sends a create again with a changed text (an importer on a later run) finds what it made.
   */
  private claim(user: RequestUser, ids: RequestIds, print: Fingerprint, made?: Made): Claim {
    if (ids.key === undefined) return undefined;
    const clientId = apiClientId(user.userId);
    const row = (mutationId: string) =>
      and(eq(clientMutationResult.clientId, clientId), eq(clientMutationResult.mutationId, mutationId));
    return async (tx) => {
      await tx
        .insert(clientMutationResult)
        .values({
          clientId,
          mutationId: ids.claim(),
          userId: user.userId,
          name: 'api.request',
          outcome: 'applied',
          result: { ...print },
        })
        .onConflictDoNothing();
      const [claimed] = await tx
        .select({ result: clientMutationResult.result })
        .from(clientMutationResult)
        .where(row(ids.claim()));
      const first = claimed?.result;
      if (first?.target === print.target && first.body === print.body) return;
      let resourceId: string | undefined;
      if (made && first?.target === print.target) {
        const applied = async (part: string) => {
          const [result] = await tx
            .select({ outcome: clientMutationResult.outcome })
            .from(clientMutationResult)
            .where(row(ids.mutation(part)));
          return result?.outcome === 'applied';
        };
        if (await applied(made.part)) resourceId = ids.row(made.row);
        else if (await applied(spare(made.part))) resourceId = ids.spareRow(this.spareRowKey, made.row);
      }
      throw new IdempotencyKeyReusedException(resourceId);
    };
  }

  /**
   * Runs one mutation through the push service and answers whether its result was already stored (a retry). The ids
   * come from the key and the mutation's name, not from its arguments, so `claim` is what refuses a key sent again
   * with other arguments.
   */
  private async run(
    user: RequestUser,
    workspaceId: string,
    ids: RequestIds,
    part: string,
    name: MutationName,
    args: Record<string, unknown>,
    claim: Claim,
  ): Promise<boolean> {
    return this.settle(await this.send(user, workspaceId, ids, part, name, args, claim));
  }

  /** `run` before the answer is judged: the result of the mutation, and whether it was already stored. */
  private async send(
    user: RequestUser,
    workspaceId: string,
    ids: RequestIds,
    part: string,
    name: MutationName,
    args: Record<string, unknown>,
    claim: Claim,
  ): Promise<{ entry: MutationResultEntry; stored: boolean }> {
    const clientId = apiClientId(user.userId);
    const mutationId = ids.mutation(part);
    const stored = await this.wasRun(user, ids, part);
    const request: PushRequest = {
      protocol_version: SYNC_PROTOCOL_VERSION,
      workspace_id: workspaceId,
      client_id: clientId,
      mutations: [{ mutation_id: mutationId, name, args }],
    };
    const [entry] = await this.pushes.push(user.userId, request, claim, true);
    if (!entry || entry.status === 'error') throw new InternalServerErrorException('Something went wrong');
    return { entry, stored };
  }

  /** Throws a rejection as its HTTP error; otherwise answers whether the result was already stored. */
  private settle({ entry, stored }: { entry: MutationResultEntry; stored: boolean }): boolean {
    if (entry.status === 'rejected') throw noteRefusedWrite(rejectionToError(entry), { replayed: stored });
    return stored;
  }

  /**
   * Copies what is stored for these ids under the former client id (idempotency.ts) to the current one, as migration
   * 0032 did, so a retry meets the answer of the release that handled the write first.
   */
  private async copyFormer(userId: string, mutationIds: string[]): Promise<void> {
    const db = this.database.db;
    const rows = await db
      .select()
      .from(clientMutationResult)
      .where(
        and(
          eq(clientMutationResult.clientId, formerApiClientId(userId)),
          eq(clientMutationResult.userId, userId),
          inArray(clientMutationResult.mutationId, mutationIds),
        ),
      );
    if (rows.length === 0) return;
    const clientId = apiClientId(userId);
    await db
      .insert(clientMutationResult)
      .values(rows.map((row) => ({ ...row, clientId })))
      .onConflictDoNothing();
  }

  /** Whether this request's mutation `part` has a stored result already: the request is a retry. */
  private async wasRun(user: RequestUser, ids: RequestIds, part: string): Promise<boolean> {
    if (ids.key !== undefined) await this.copyFormer(user.userId, [ids.claim(), ids.mutation(part)]);
    const [stored] = await this.database.db
      .select({ mutationId: clientMutationResult.mutationId })
      .from(clientMutationResult)
      .where(
        and(
          eq(clientMutationResult.clientId, apiClientId(user.userId)),
          eq(clientMutationResult.mutationId, ids.mutation(part)),
        ),
      );
    return stored !== undefined;
  }
}
