import { type IssueStatus, type MutationName, mutationRegistry } from '@thrustq/shared';
import {
  IMPORT_FAILURE_LIMIT,
  type ImportPhase,
  type ImportReport,
  type ImportSourceKind,
  type StartDataImport,
} from '@thrustq/shared/data-import';
import { and, eq, isNull, like, sql } from 'drizzle-orm';
import { errorForLog } from '../common/error-for-log.js';
import { type Db, isAnyUuid, type Transaction } from '../database/database.js';
import { comment, issue, issueImportLink, label, project } from '../database/schema.js';
import type { Actor, PermissionService } from '../permission/permission.service.js';
import { commentCreate } from '../sync/handlers/comment.js';
import { issueCreate } from '../sync/handlers/issue.js';
import { issueRelationAdd } from '../sync/handlers/issue-relation.js';
import { labelCreate } from '../sync/handlers/label.js';
import { type MutationContext, toRejection } from '../sync/mutation.js';
import { planStructure } from './import-plan.js';
import { commentBody, headerUrl, issueDescription, issueTitle, labelName, urlIdentity } from './import-text.js';
import { SOURCE_NAMES, type SourceData, type SourceIssue } from './source.js';

// What an import writes (docs/guides/import-in-app.md). Every row is made by the handler of a mutation of the registry,
// as the person who started the import: numbering, visibility, the change log and Activity are the mutation's. Each
// issue and comment is one transaction with its link (`issue_import_link`), so a run that is stopped, retried or
// repeated never makes it twice.

export interface ImportWrite {
  readonly importId: string;
  readonly actor: Actor;
  readonly source: ImportSourceKind;
  readonly mapping: StartDataImport;
}

export interface WriteDeps {
  readonly db: Db;
  readonly permissions: PermissionService;
  readonly now: () => Date;
  readonly logger: { warn(message: string): void };
  /** Saves how far the import is. Throws when it is to stop: canceled, or out of time. */
  readonly checkpoint: (phase: ImportPhase, done: number, total: number, report: ImportReport) => Promise<void>;
}

/** Another run linked the same thing first: this transaction is undone. */
class LinkedMeanwhile extends Error {}

/** As many unexpected errors in a row as stop the run: the database is then more likely at fault than an issue. */
const MAX_ERRORS_IN_A_ROW = 5;

/** How many comments of one issue, or relations, are made between two looks at whether to go on. */
const CHECK_EVERY = 50;

interface Link {
  readonly issueId: string;
  readonly commentId: string | null;
  readonly importId: string;
}

/** An adopted link's import: an issue a command-line importer made, so no import of the app counts it as its own. */
const ADOPTED = '00000000-0000-0000-0000-000000000000';

export async function readLinks(
  db: Db,
  workspaceId: string,
  source: ImportSourceKind,
): Promise<{ issues: Map<string, Link>; comments: Map<string, Link> }> {
  const rows = await db
    .select()
    .from(issueImportLink)
    .where(and(eq(issueImportLink.workspaceId, workspaceId), eq(issueImportLink.source, source)));
  const issues = new Map<string, Link>();
  const comments = new Map<string, Link>();
  for (const row of rows) (row.kind === 'issue' ? issues : comments).set(row.externalId, row);
  return { issues, comments };
}

/**
 * The issues a command-line importer made (`scripts/import-*`) have no link, only its header. Those the person made
 * are found by it, so the import doesn't make them again: the issue ID by external ID.
 */
export async function findAdoptable(
  db: Db,
  { actor, source }: Pick<ImportWrite, 'actor' | 'source'>,
  issues: readonly SourceIssue[],
): Promise<Map<string, string>> {
  if (issues.length === 0) return new Map();
  const rows = await db
    .select({ id: issue.id, header: sql<string>`split_part(${issue.description}, E'\n', 1)` })
    .from(issue)
    .innerJoin(project, eq(project.id, issue.projectId))
    .where(
      and(
        eq(project.workspaceId, actor.workspaceId),
        eq(issue.creatorId, actor.userId),
        like(issue.description, `Imported from ${SOURCE_NAMES[source]} %`),
      ),
    )
    .orderBy(issue.id);
  const byUrl = new Map<string, string>();
  for (const row of rows) {
    const url = headerUrl(source, row.header);
    if (url && !byUrl.has(urlIdentity(source, url))) byUrl.set(urlIdentity(source, url), row.id);
  }
  return new Map(
    issues.flatMap((entry) => {
      const id = byUrl.get(urlIdentity(source, entry.url));
      return id ? [[entry.externalId, id] as const] : [];
    }),
  );
}

async function newId(db: Db | Transaction): Promise<string> {
  const { rows } = await db.execute<{ id: string }>(sql`select uuidv7() as id`);
  const id = rows[0]?.id;
  if (!id) throw new Error('uuidv7() answered nothing');
  return id;
}

/** The arguments as the registry takes them: what a handler expects has been through its schema. */
function parsed<T>(name: MutationName, args: T): T {
  const result = mutationRegistry.get(name)?.args.safeParse(args);
  if (!result?.success) throw new InvalidArgs();
  return result.data as T;
}

class InvalidArgs extends Error {}

const reasonOf = (error: unknown): string =>
  toRejection(error)?.code ?? (error instanceof InvalidArgs ? 'invalid' : 'internal');

export async function writeImport(deps: WriteDeps, run: ImportWrite, data: SourceData): Promise<ImportReport> {
  const { db, permissions, logger, checkpoint } = deps;
  const { actor, source, importId, mapping } = run;
  const { workspaceId } = actor;
  const report: ImportReport = {
    issuesCreated: 0,
    issuesSkipped: 0,
    commentsCreated: 0,
    labelsCreated: 0,
    unassigned: 0,
    failed: 0,
    failures: [],
  };
  let errorsInARow = 0;

  /** One mutation and what goes with it, in a transaction of its own, as the person. */
  const mutate = <T>(work: (context: MutationContext) => Promise<T>): Promise<T> =>
    db.transaction(async (tx) => {
      await permissions.assertMember(tx, actor);
      return work({ tx, actor, permissions, now: deps.now(), origin: 'import' });
    });

  const fail = (ref: string, error: unknown) => {
    if (reasonOf(error) === 'internal') {
      logger.warn(`Import ${importId}: an item was not made: ${errorForLog(error).split('\n', 1)[0]}`);
      if (++errorsInARow >= MAX_ERRORS_IN_A_ROW) throw error;
    }
    report.failed++;
    if (report.failures.length < IMPORT_FAILURE_LIMIT) report.failures.push({ ref, reason: reasonOf(error) });
  };

  const link = async (
    tx: Transaction,
    kind: 'issue' | 'comment',
    externalId: string,
    issueId: string,
    commentId: string | null = null,
    by = importId,
  ) => {
    const made = await tx
      .insert(issueImportLink)
      .values({ workspaceId, source, kind, externalId, issueId, commentId, importId: by })
      .onConflictDoNothing()
      .returning({ issueId: issueImportLink.issueId });
    if (made.length === 0) throw new LinkedMeanwhile();
  };

  const links = await readLinks(db, workspaceId, source);
  await adopt(db, run, data, links, link);

  await checkpoint('labels', 0, data.issues.length, report);
  const labelIds = await labelsFor(deps, run, data, links.issues, mutate, report);

  // Where an assignee can go: the people who can see the project.
  const assignees = new Map<string, string>();
  const wanted = new Map(mapping.people.map((entry) => [entry.key, entry.userId]));
  for (const userId of new Set(wanted.values())) {
    const [member] = await db.transaction((tx) => permissions.lockCurrentMembers(tx, workspaceId, [userId]));
    if (member && (await permissions.canSeeProject(db, { userId, workspaceId }, mapping.projectId))) {
      for (const [key, mapped] of wanted) if (mapped === userId) assignees.set(key, userId);
    }
  }
  const statuses = new Map(mapping.statuses.map((entry) => [entry.key, entry]));
  const suggested = new Map(data.states.map((state) => [state.key, state.suggested]));
  const structure = planStructure(data.issues);

  const addComments = async (entry: SourceIssue, issueId: string, done: number) => {
    for (const [index, source_] of entry.comments.entries()) {
      // An issue can have thousands: a stop is not left waiting for all of them.
      if (index > 0 && index % CHECK_EVERY === 0) await checkpoint('issues', done, structure.order.length, report);
      const known = links.comments.get(source_.externalId);
      if (known) {
        if (known.importId === importId) report.commentsCreated++;
        continue;
      }
      const thread = source_.parentExternalId ? links.comments.get(source_.parentExternalId)?.commentId : null;
      const make = (parentId: string | null) =>
        mutate(async (context) => {
          const id = await newId(context.tx);
          const args = parsed('comment.create', {
            id,
            issue_id: issueId,
            body: commentBody(source, source_),
            parent_id: parentId,
            references: false,
          });
          await commentCreate(args, context);
          await link(context.tx, 'comment', source_.externalId, issueId, id);
          return id;
        });
      try {
        // A reply whose thread is gone comes in as a comment of its own.
        const id = await make(thread ?? null).catch((error) => {
          if (!thread || !toRejection(error)) throw error;
          return make(null);
        });
        links.comments.set(source_.externalId, { issueId, commentId: id, importId });
        report.commentsCreated++;
        errorsInARow = 0;
      } catch (error) {
        if (error instanceof LinkedMeanwhile) continue;
        fail(entry.ref, error);
      }
    }
  };

  const createIssueOf = async (entry: SourceIssue) => {
    const mapped = statuses.get(entry.stateKey);
    const status: IssueStatus = mapped?.status ?? suggested.get(entry.stateKey) ?? 'backlog';
    const parentExternalId = structure.parentOf.get(entry.externalId);
    const parentId = parentExternalId ? (links.issues.get(parentExternalId)?.issueId ?? null) : null;
    const assigneeId = entry.assigneeKey ? (assignees.get(entry.assigneeKey) ?? null) : null;
    const make = (parent: string | null, assignee: string | null) =>
      mutate(async (context) => {
        const id = await newId(context.tx);
        const args = {
          id,
          project_id: mapping.projectId,
          title: issueTitle(source, entry),
          description: issueDescription(source, entry, structure.ancestorsOf(entry)),
          status,
          status_id: mapped?.statusId,
          priority: entry.priority ?? undefined,
          assignee_id: assignee,
          label_ids: entry.labelKeys.flatMap((key) => labelIds.get(key) ?? []),
          due_date: entry.dueDate,
          parent_id: parent,
          estimate: entry.estimate,
          created_at: new Date(entry.createdAt).toISOString(),
          references: false,
        };
        // A date or an estimate the registry doesn't take is left out: the header says it.
        const taken = mutationRegistry.get('issue.create')?.args.safeParse(args);
        const refused = new Set(taken?.success ? [] : (taken?.error.issues.map((found) => found.path[0]) ?? []));
        await issueCreate(
          parsed('issue.create', {
            ...args,
            due_date: refused.has('due_date') ? null : args.due_date,
            estimate: refused.has('estimate') ? null : args.estimate,
          }),
          context,
        );
        await link(context.tx, 'issue', entry.externalId, id);
        return id;
      });
    let assignee = assigneeId;
    let parent = parentId;
    for (;;) {
      try {
        const id = await make(parent, assignee);
        if (entry.assigneeKey && wanted.has(entry.assigneeKey) && assignee === null) report.unassigned++;
        return id;
      } catch (error) {
        const code = toRejection(error)?.code;
        // A person who lost access meanwhile, or a parent that can't take a sub-issue any more: the issue still comes.
        if (code === 'assignee_no_access' && assignee !== null) assignee = null;
        else if ((code === 'invalid_parent' || code === 'not_found') && parent !== null) parent = null;
        else throw error;
      }
    }
  };

  let done = 0;
  for (const entry of structure.order) {
    await checkpoint('issues', done, structure.order.length, report);
    done++;
    let linked = links.issues.get(entry.externalId);
    if (linked) {
      if (linked.importId === importId) report.issuesCreated++;
      else report.issuesSkipped++;
    } else {
      try {
        const id = await createIssueOf(entry);
        linked = { issueId: id, commentId: null, importId };
        links.issues.set(entry.externalId, linked);
        report.issuesCreated++;
        errorsInARow = 0;
      } catch (error) {
        if (!(error instanceof LinkedMeanwhile)) fail(entry.ref, error);
        continue;
      }
    }
    if (entry.comments.length === 0) continue;
    // An issue in the trash, archived, or out of the person's sight gets nothing more.
    const [open] = await db
      .select({ id: issue.id })
      .from(issue)
      .innerJoin(project, eq(project.id, issue.projectId))
      .where(
        and(
          eq(issue.id, linked.issueId),
          isNull(issue.deletedAt),
          isNull(issue.archivedAt),
          isNull(project.archivedAt),
        ),
      );
    if (open && (await permissions.canSeeIssue(db, actor, linked.issueId)))
      await addComments(entry, linked.issueId, done);
  }

  await checkpoint('relations', done, structure.order.length, report);
  for (const [index, relation] of data.relations.entries()) {
    if (index > 0 && index % CHECK_EVERY === 0) await checkpoint('relations', done, structure.order.length, report);
    const from = links.issues.get(relation.fromExternalId);
    const to = links.issues.get(relation.toExternalId);
    // Only for an issue this import made: a relation removed here between two older ones stays removed.
    if (!from || !to || (from.importId !== importId && to.importId !== importId)) continue;
    try {
      await mutate((context) =>
        issueRelationAdd(
          parsed('issue_relation.add', {
            issue_id: from.issueId,
            related_issue_id: to.issueId,
            type: relation.type,
          }),
          context,
        ),
      );
    } catch (error) {
      fail(data.issues.find((entry) => entry.externalId === relation.fromExternalId)?.ref ?? '', error);
    }
  }
  await checkpoint('relations', done, structure.order.length, report);
  return report;
}

/** Links what a command-line importer made, and its comments by the address in their first line. */
async function adopt(
  db: Db,
  run: ImportWrite,
  data: SourceData,
  links: { issues: Map<string, Link>; comments: Map<string, Link> },
  link: (
    tx: Transaction,
    kind: 'issue' | 'comment',
    externalId: string,
    issueId: string,
    commentId: string | null,
    by: string,
  ) => Promise<void>,
): Promise<void> {
  const unlinked = data.issues.filter((entry) => !links.issues.has(entry.externalId));
  const found = await findAdoptable(db, run, unlinked);
  for (const entry of unlinked) {
    const issueId = found.get(entry.externalId);
    if (!issueId) continue;
    const existing = await db
      .select({ id: comment.id, first: sql<string>`split_part(${comment.body}, E'\n', 1)` })
      .from(comment)
      .where(and(eq(comment.issueId, issueId), eq(comment.authorId, run.actor.userId)));
    const theirs = entry.comments.flatMap((source) => {
      // The fragment stays when an issue is renamed; the address before it may not.
      const anchor = source.url.includes('#') ? source.url.slice(source.url.indexOf('#')) : source.url;
      const match = existing.find((row) => row.first.trimEnd().endsWith(`${anchor})`));
      return match ? [{ externalId: source.externalId, commentId: match.id }] : [];
    });
    await db.transaction(async (tx) => {
      await link(tx, 'issue', entry.externalId, issueId, null, ADOPTED);
      for (const row of theirs) await link(tx, 'comment', row.externalId, issueId, row.commentId, ADOPTED);
    });
    links.issues.set(entry.externalId, { issueId, commentId: null, importId: ADOPTED });
    for (const row of theirs)
      links.comments.set(row.externalId, { issueId, commentId: row.commentId, importId: ADOPTED });
  }
}

/** The label of each source label's key, for the issues still to be made: the mapped one, else one of its name. */
async function labelsFor(
  { db }: WriteDeps,
  { actor, mapping }: ImportWrite,
  data: SourceData,
  imported: ReadonlyMap<string, Link>,
  mutate: <T>(work: (context: MutationContext) => Promise<T>) => Promise<T>,
  report: ImportReport,
): Promise<Map<string, string>> {
  const used = new Set(
    data.issues.filter((entry) => !imported.has(entry.externalId)).flatMap((entry) => entry.labelKeys),
  );
  const chosen = new Map(mapping.labels.map((entry) => [entry.key, entry]));
  const result = new Map<string, string>();
  const mappedIds = mapping.labels.flatMap((entry) => (entry.action === 'map' ? [entry.labelId] : []));
  const there = new Set(
    mappedIds.length === 0
      ? []
      : (
          await db
            .select({ id: label.id })
            .from(label)
            .where(
              and(eq(label.workspaceId, actor.workspaceId), isAnyUuid(label.id, mappedIds), eq(label.isGroup, false)),
            )
        ).map((row) => row.id),
  );
  const named = (name: string) =>
    db
      .select({ id: label.id, isGroup: label.isGroup })
      .from(label)
      .where(and(eq(label.workspaceId, actor.workspaceId), sql`lower(${label.name}) = lower(${name})`));
  for (const source of data.labels) {
    if (!used.has(source.key)) continue;
    const entry = chosen.get(source.key);
    if (entry?.action === 'skip') continue;
    // A label deleted since it was picked is treated as not picked.
    if (entry?.action === 'map' && there.has(entry.labelId)) {
      result.set(source.key, entry.labelId);
      continue;
    }
    const name = labelName(source.name);
    if (name === '') continue;
    let [found] = await named(name);
    if (!found) {
      try {
        await mutate(async (context) => {
          await labelCreate(
            parsed('label.create', { id: await newId(context.tx), name, color: source.color }),
            context,
          );
        });
        report.labelsCreated++;
      } catch (error) {
        // Made meanwhile under this name.
        if (toRejection(error)?.code !== 'label_name_taken') throw error;
      }
      [found] = await named(name);
    }
    // A group holds labels and is on no issue.
    if (found && !found.isGroup) result.set(source.key, found.id);
  }
  return result;
}
