import { Injectable } from '@nestjs/common';
import {
  type ActivityEventRefSide,
  compareTeamStatuses,
  WORKSPACE_EXPORT_FORMAT,
  WORKSPACE_EXPORT_VERSION,
  type WorkspaceExport,
} from '@thrustq/shared';
import { and, asc, eq, gt, isNotNull, isNull, or, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AttachmentStorage } from '../attachment/attachment-storage.js';
import { RateLimitedException } from '../common/errors.js';
import { Database, isAnyUuid, type Transaction } from '../database/database.js';
import {
  activityEvent,
  activityEventRef,
  attachment,
  attachmentBlob,
  comment,
  cycle,
  document,
  documentComment,
  documentTemplate,
  initiative,
  initiativeProject,
  initiativeUpdate,
  issue,
  issueAlias,
  issueLabel,
  issueRelation,
  issueTemplate,
  label,
  milestone,
  project,
  projectUpdate,
  projectUpdateComment,
  projectUpdateReaction,
  reaction,
  team,
  teamStatus,
  workspace,
} from '../database/schema.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import { projectVisibleTo, teamVisibleTo } from '../permission/visibility.js';

/** How many issues are loaded, with their comments and Activity, and written at a time. */
export const EXPORT_BATCH_SIZE = 200;

/** How much of a file is encoded and written at a time: a multiple of 3, so the pieces of base64 join. */
const FILE_SLICE_BYTES = 3 * 256 * 1024;

/** Exports running at once in this process, so they can never take the whole connection pool (10). */
export const MAX_CONCURRENT_EXPORTS = 2;

/** What `Retry-After` says when an export is refused for being too many. */
const RETRY_AFTER_SECONDS = 30;

/**
 * How long the export's transaction may sit between two queries before PostgreSQL ends it. A download waits on the
 * client between batches (`EXPORT_DRAIN_TIMEOUT_MS` is shorter); this is the backstop for a connection that went away
 * without a `close` event, so the pooled connection comes back anyway.
 */
const IDLE_IN_TRANSACTION_TIMEOUT = '60s';

/** Where the export goes. The service never touches HTTP: the controller turns these into a response. */
export interface ExportSink {
  /** Called once, after the person is known to be an owner and before the first `write`. Nothing is sent before it. */
  start(file: { filename: string }): void;
  /** Sends a piece of the file. Resolves when the sink can take more (backpressure); rejects when the client is gone. */
  write(chunk: string): Promise<void>;
}

type MoveEnd = { projectId: string; identifier: string };

const iso = (date: Date) => date.toISOString();

/**
 * The owner's export of a workspace (#133, docs/guides/workspace-export.md): one JSON file with the people, teams,
 * projects, labels, templates, for every issue its comments and Activity, the documents with their comments, and the
 * attached files.
 *
 * It is read in one repeatable-read, read-only transaction, so the file is one consistent moment even while people
 * keep working, and it is **streamed**: the small parts first, then the issues a project at a time in batches, each
 * batch written before the next is read. Memory stays at one batch, whatever the size of the workspace.
 *
 * What is read goes through the permission rule like everything else (data-model.md: "Export (owner only): Owners see
 * everything, through the same view"): the projects and teams are the ones `visible_*` gives the owner.
 */
@Injectable()
export class WorkspaceExportService {
  /** The workspaces being exported now: one export each, and `MAX_CONCURRENT_EXPORTS` in all. */
  private readonly running = new Set<string>();

  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
    private readonly storage: AttachmentStorage,
  ) {}

  /**
   * Writes the export of `workspaceId` to `sink`. Throws `NotFoundException` before anything is sent when the person
   * is not a member and `ForbiddenException` when they are not an owner (D3), and `RateLimitedException` (429) when
   * this workspace is already being exported or `MAX_CONCURRENT_EXPORTS` are running: an export holds a pooled
   * connection and a transaction for as long as the download takes. An error after `start` leaves a partial file: the
   * caller must end the response abnormally so the download fails rather than looks complete.
   */
  async export(
    userId: string,
    workspaceId: string,
    sink: ExportSink,
    options: { batchSize?: number; now?: Date } = {},
  ): Promise<void> {
    const batchSize = options.batchSize ?? EXPORT_BATCH_SIZE;
    const actor: Actor = { userId, workspaceId };
    let claimed = false;
    try {
      await this.database.snapshot(async (tx) => {
        await this.permissions.assertOwner(tx, actor);
        // Claimed only after the check, so someone who may not export can't take a place from someone who may.
        if (this.running.has(workspaceId) || this.running.size >= MAX_CONCURRENT_EXPORTS) {
          throw new RateLimitedException(RETRY_AFTER_SECONDS);
        }
        this.running.add(workspaceId);
        claimed = true;
        await tx.execute(
          sql`set local idle_in_transaction_session_timeout = ${sql.raw(`'${IDLE_IN_TRANSACTION_TIMEOUT}'`)}`,
        );
        await this.write(tx, actor, sink, batchSize, options.now ?? new Date());
      });
    } finally {
      if (claimed) this.running.delete(workspaceId);
    }
  }

  /** The file itself: the small lists, then the issues in batches. Runs inside the export's snapshot. */
  private async write(tx: Transaction, actor: Actor, sink: ExportSink, batchSize: number, exportedAt: Date) {
    const { userId, workspaceId } = actor;
    const [workspaceRow] = await tx.select().from(workspace).where(eq(workspace.id, workspaceId));
    if (!workspaceRow) throw new Error('The workspace of a current member does not exist');

    const members = await this.permissions.listMembers(tx, workspaceId);
    const teams = await tx
      .select()
      .from(team)
      .where(and(eq(team.workspaceId, workspaceId), teamVisibleTo(userId, team.id)))
      .orderBy(asc(team.createdAt), asc(team.id));
    const projects = await tx
      .select()
      .from(project)
      .where(and(eq(project.workspaceId, workspaceId), projectVisibleTo(userId, project.id)))
      .orderBy(asc(project.prefix), asc(project.id));
    const labels = await tx
      .select()
      .from(label)
      .where(eq(label.workspaceId, workspaceId))
      .orderBy(asc(label.createdAt), asc(label.id));
    // Every cycle still stored of a team the person can see: the rows an issue's `cycleId` and its `cycle_changed` and
    // `cycle_rollover` entries name. Through the same view as the teams.
    const teamOrder = new Map(teams.map((row, index) => [row.id, index]));
    const cycles = (
      await tx
        .select()
        .from(cycle)
        .where(and(eq(cycle.workspaceId, workspaceId), teamVisibleTo(userId, cycle.teamId)))
    ).sort((a, b) => (teamOrder.get(a.teamId) ?? 0) - (teamOrder.get(b.teamId) ?? 0) || a.number - b.number);
    // Of the projects in the file, through the same view as they are.
    const milestones = await tx
      .select()
      .from(milestone)
      .where(and(eq(milestone.workspaceId, workspaceId), projectVisibleTo(userId, milestone.projectId)))
      .orderBy(asc(milestone.createdAt), asc(milestone.id));
    const updates = await tx
      .select()
      .from(projectUpdate)
      .where(and(eq(projectUpdate.workspaceId, workspaceId), projectVisibleTo(userId, projectUpdate.projectId)))
      .orderBy(asc(projectUpdate.createdAt), asc(projectUpdate.id));
    const initiatives = await tx
      .select()
      .from(initiative)
      .where(eq(initiative.workspaceId, workspaceId))
      .orderBy(asc(initiative.createdAt), asc(initiative.id));
    const initiativeLinks = await tx
      .select()
      .from(initiativeProject)
      .where(and(eq(initiativeProject.workspaceId, workspaceId), projectVisibleTo(userId, initiativeProject.projectId)))
      .orderBy(asc(initiativeProject.createdAt), asc(initiativeProject.id));
    const initiativeUpdates = await tx
      .select()
      .from(initiativeUpdate)
      .where(eq(initiativeUpdate.workspaceId, workspaceId))
      .orderBy(asc(initiativeUpdate.createdAt), asc(initiativeUpdate.id));
    // Of the same projects, through the same view. Oldest first, as the reactions of an issue.
    const updateComments = await tx
      .select()
      .from(projectUpdateComment)
      .where(
        and(
          eq(projectUpdateComment.workspaceId, workspaceId),
          projectVisibleTo(userId, projectUpdateComment.projectId),
        ),
      )
      .orderBy(asc(projectUpdateComment.createdAt), asc(projectUpdateComment.id));
    const updateReactions = await tx
      .select()
      .from(projectUpdateReaction)
      .where(
        and(
          eq(projectUpdateReaction.workspaceId, workspaceId),
          projectVisibleTo(userId, projectUpdateReaction.projectId),
        ),
      )
      .orderBy(asc(projectUpdateReaction.createdAt), asc(projectUpdateReaction.id));
    const reactionsOf = (updateId: string, commentId: string | null) =>
      updateReactions
        .filter((row) => row.projectUpdateId === updateId && row.commentId === commentId)
        .map((row) => ({ userId: row.userId, emoji: row.emoji, createdAt: iso(row.createdAt) }));
    const statuses = await tx
      .select()
      .from(teamStatus)
      .where(and(eq(teamStatus.workspaceId, workspaceId), teamVisibleTo(userId, teamStatus.teamId)));
    statuses.sort(compareTeamStatuses);
    const teamMembers = await this.permissions.teamMemberIds(
      tx,
      teams.map((row) => row.id),
    );
    const projectMembers = await this.permissions.projectMemberIds(
      tx,
      projects.map((row) => row.id),
    );

    // A template that names a project is only for those who see the project, as in the sync.
    const templates = await tx
      .select()
      .from(issueTemplate)
      .where(
        and(
          eq(issueTemplate.workspaceId, workspaceId),
          or(isNull(issueTemplate.teamId), teamVisibleTo(userId, issueTemplate.teamId)),
          or(isNull(issueTemplate.projectId), projectVisibleTo(userId, issueTemplate.projectId)),
        ),
      )
      .orderBy(asc(issueTemplate.createdAt), asc(issueTemplate.id));
    const documentTemplates = await tx
      .select()
      .from(documentTemplate)
      .where(
        and(
          eq(documentTemplate.workspaceId, workspaceId),
          or(isNull(documentTemplate.teamId), teamVisibleTo(userId, documentTemplate.teamId)),
        ),
      )
      .orderBy(asc(documentTemplate.createdAt), asc(documentTemplate.id));

    sink.start({ filename: `${workspaceRow.slug}-export-${exportedAt.toISOString().slice(0, 10)}.json` });
    const { write } = sink;
    const lines = (items: readonly unknown[]) => items.map((item) => `\n    ${JSON.stringify(item)}`).join(',');
    await write(
      [
        '{',
        `\n  "format": ${JSON.stringify(WORKSPACE_EXPORT_FORMAT)},`,
        `\n  "version": ${WORKSPACE_EXPORT_VERSION},`,
        `\n  "exportedAt": ${JSON.stringify(iso(exportedAt))},`,
        `\n  "workspace": ${JSON.stringify({
          id: workspaceRow.id,
          name: workspaceRow.name,
          slug: workspaceRow.slug,
          createdAt: iso(workspaceRow.createdAt),
        })},`,
        `\n  "members": [${lines(
          members.map((row) => ({
            userId: row.userId,
            email: row.email,
            name: row.name,
            role: row.role,
            joinedAt: iso(row.joinedAt),
            removedAt: row.removedAt ? iso(row.removedAt) : null,
          })),
        )}\n  ],`,
        `\n  "teams": [${lines(
          teams.map((row) => ({
            id: row.id,
            name: row.name,
            defaultProjectId: row.defaultProjectId,
            access: row.access,
            parentId: row.parentId,
            memberIds: teamMembers.get(row.id) ?? [],
            cyclesEnabled: row.cyclesEnabled,
            cycleLengthWeeks: row.cycleLengthWeeks,
            cycleStartWeekday: row.cycleStartWeekday,
            cycleCooldownWeeks: row.cycleCooldownWeeks,
            cycleAutoAdd: row.cycleAutoAdd,
            estimateScale: row.estimateScale,
            triageEnabled: row.triageEnabled,
            slaRules: {
              urgent: row.slaUrgentHours,
              high: row.slaHighHours,
              medium: row.slaMediumHours,
              low: row.slaLowHours,
            },
            statuses: statuses
              .filter((status) => status.teamId === row.id)
              .map(({ id, category, name, color }) => ({ id, category, name, color })),
            createdAt: iso(row.createdAt),
          })),
        )}\n  ],`,
        `\n  "projects": [${lines(
          projects.map((row) => ({
            id: row.id,
            teamId: row.teamId,
            name: row.name,
            prefix: row.prefix,
            access: row.access,
            archivedAt: row.archivedAt ? iso(row.archivedAt) : null,
            memberIds: projectMembers.get(row.id) ?? [],
            description: row.description,
            icon: row.icon,
            color: row.color,
            status: row.status,
            priority: row.priority,
            leadId: row.leadId,
            startDate: row.startDate,
            targetDate: row.targetDate,
            createdAt: iso(row.createdAt),
          })),
        )}\n  ],`,
        `\n  "labels": [${lines(
          labels.map((row) => ({
            id: row.id,
            name: row.name,
            color: row.color,
            description: row.description,
            parentId: row.parentId,
            isGroup: row.isGroup,
            createdAt: iso(row.createdAt),
          })),
        )}\n  ],`,
        `\n  "cycles": [${lines(
          cycles.map((row) => ({
            id: row.id,
            teamId: row.teamId,
            number: row.number,
            name: row.name,
            startsOn: row.startsOn,
            endsOn: row.endsOn,
            description: row.description,
            createdAt: iso(row.createdAt),
          })),
        )}\n  ],`,
        `\n  "milestones": [${lines(
          milestones.map((row) => ({
            id: row.id,
            projectId: row.projectId,
            name: row.name,
            description: row.description,
            targetDate: row.targetDate,
            createdAt: iso(row.createdAt),
          })),
        )}\n  ],`,
        `\n  "projectUpdates": [${lines(
          updates.map((row) => ({
            id: row.id,
            projectId: row.projectId,
            authorId: row.authorId,
            health: row.health,
            body: row.body,
            createdAt: iso(row.createdAt),
            editedAt: row.editedAt ? iso(row.editedAt) : null,
            comments: updateComments
              .filter((comment) => comment.projectUpdateId === row.id)
              .map((comment) => ({
                id: comment.id,
                authorId: comment.authorId,
                body: comment.body,
                createdAt: iso(comment.createdAt),
                editedAt: comment.editedAt ? iso(comment.editedAt) : null,
                reactions: reactionsOf(row.id, comment.id),
              })),
            reactions: reactionsOf(row.id, null),
          })),
        )}\n  ],`,
        `\n  "templates": [${lines(
          templates.map((row) => ({
            id: row.id,
            teamId: row.teamId,
            projectId: row.projectId,
            name: row.name,
            title: row.title,
            description: row.description,
            status: row.status,
            statusId: row.statusId,
            priority: row.priority,
            assigneeId: row.assigneeId,
            labelIds: row.labelIds,
            dueInDays: row.dueInDays,
            estimate: row.estimate,
            subIssues: row.subIssues,
            repeat:
              row.repeatUnit && row.repeatEvery && row.repeatFrom && row.repeatNext && row.repeatBy
                ? {
                    unit: row.repeatUnit,
                    every: row.repeatEvery,
                    from: row.repeatFrom,
                    next: row.repeatNext,
                    byId: row.repeatBy,
                  }
                : null,
            createdBy: row.createdBy,
            createdAt: iso(row.createdAt),
            updatedAt: iso(row.updatedAt),
          })),
        )}\n  ],`,
        `\n  "documentTemplates": [${lines(
          documentTemplates.map((row) => ({
            id: row.id,
            teamId: row.teamId,
            name: row.name,
            title: row.title,
            content: row.content,
            icon: row.icon,
            color: row.color,
            createdBy: row.createdBy,
            createdAt: iso(row.createdAt),
            updatedAt: iso(row.updatedAt),
          })),
        )}\n  ],`,
        `\n  "initiatives": [${lines(
          initiatives.map((row) => ({
            id: row.id,
            name: row.name,
            description: row.description,
            icon: row.icon,
            color: row.color,
            status: row.status,
            ownerId: row.ownerId,
            creatorId: row.creatorId,
            targetDate: row.targetDate,
            parentId: row.parentId,
            projectIds: initiativeLinks.filter((link) => link.initiativeId === row.id).map((link) => link.projectId),
            createdAt: iso(row.createdAt),
          })),
        )}\n  ],`,
        `\n  "initiativeUpdates": [${lines(
          initiativeUpdates.map((row) => ({
            id: row.id,
            initiativeId: row.initiativeId,
            authorId: row.authorId,
            health: row.health,
            body: row.body,
            createdAt: iso(row.createdAt),
            editedAt: row.editedAt ? iso(row.editedAt) : null,
          })),
        )}\n  ],`,
        '\n  "issues": [',
      ].join(''),
    );

    // Prefixes of every project, for the IDs an issue had in another project (aliases, moves). Another project's
    // prefix is visible to an owner, who sees them all.
    const prefixes = new Map(projects.map((row) => [row.id, row.prefix]));
    // An issue's cycle is its team's, and the team is visible whenever the project is; the set makes the file refer
    // only to cycles it contains, whatever the data.
    const cycleIds = new Set(cycles.map((row) => row.id));
    let first = true;
    for (const { id: projectId } of projects) {
      let after = 0;
      for (;;) {
        const rows = await tx
          .select()
          .from(issue)
          .where(and(eq(issue.projectId, projectId), gt(issue.number, after), isNull(issue.deletedAt)))
          .orderBy(asc(issue.number))
          .limit(batchSize);
        if (rows.length === 0) break;
        after = rows[rows.length - 1]?.number ?? after;
        const items = await this.exportIssues(tx, rows, prefixes, cycleIds);
        await write(`${first ? '' : ','}${lines(items)}`);
        first = false;
        if (rows.length < batchSize) break;
      }
    }
    await write('\n  ],\n  "relations": [');
    await this.writeRelations(tx, actor, write, batchSize);
    await write('\n  ],\n  "documents": [');
    await this.writeDocuments(tx, actor, write, batchSize);
    await write('\n  ],\n  "attachments": [');
    await this.writeAttachments(tx, actor, write, batchSize);
    await write('\n  ]\n}\n');
  }

  /** A document the person sees: the workspace's own, or one of a team or project they see. */
  private documentVisible(userId: string): SQL | undefined {
    return or(
      and(isNull(document.teamId), isNull(document.projectId)),
      teamVisibleTo(userId, document.teamId),
      projectVisibleTo(userId, document.projectId),
    );
  }

  /** The documents (#710) in batches by id, with their comments; through the same views as their places. */
  private async writeDocuments(
    tx: Transaction,
    { userId, workspaceId }: Actor,
    write: ExportSink['write'],
    batchSize: number,
  ): Promise<void> {
    let after: string | null = null;
    let wrote = false;
    for (;;) {
      const rows: (typeof document.$inferSelect)[] = await tx
        .select()
        .from(document)
        .where(
          and(
            eq(document.workspaceId, workspaceId),
            isNull(document.deletedAt),
            this.documentVisible(userId),
            after === null ? undefined : gt(document.id, after),
          ),
        )
        .orderBy(asc(document.id))
        .limit(batchSize);
      if (rows.length === 0) break;
      after = rows[rows.length - 1]?.id ?? after;
      const comments = await tx
        .select()
        .from(documentComment)
        .where(
          and(
            isAnyUuid(
              documentComment.documentId,
              rows.map((row) => row.id),
            ),
            isNull(documentComment.deletedAt),
          ),
        )
        .orderBy(asc(documentComment.createdAt), asc(documentComment.id));
      const items: WorkspaceExport['documents'] = rows.map((row) => ({
        id: row.id,
        teamId: row.teamId,
        projectId: row.projectId,
        parentId: row.parentId,
        title: row.title,
        content: row.content,
        icon: row.icon,
        color: row.color,
        creatorId: row.creatorId,
        updatedById: row.updatedBy,
        createdAt: iso(row.createdAt),
        updatedAt: iso(row.updatedAt),
        reactions: row.reactions.map((reaction) => ({ userId: reaction.user_id, emoji: reaction.emoji })),
        comments: comments
          .filter((item) => item.documentId === row.id)
          .map((item) => ({
            id: item.id,
            authorId: item.authorId,
            body: item.body,
            parentId: item.parentId,
            createdAt: iso(item.createdAt),
            editedAt: item.editedAt ? iso(item.editedAt) : null,
            resolvedAt: item.resolvedAt ? iso(item.resolvedAt) : null,
            resolvedById: item.resolvedBy,
            reactions: item.reactions.map((reaction) => ({ userId: reaction.user_id, emoji: reaction.emoji })),
          })),
      }));
      await write(`${wrote ? ',' : ''}${items.map((item) => `\n    ${JSON.stringify(item)}`).join(',')}`);
      wrote = true;
      if (rows.length < batchSize) break;
    }
  }

  /**
   * The files of the exported issues and documents, one at a time, so memory holds one file however many there are.
   * Uploads for an issue or document not made yet are their uploader's alone and are not exported.
   */
  private async writeAttachments(
    tx: Transaction,
    { userId, workspaceId }: Actor,
    write: ExportSink['write'],
    batchSize: number,
  ): Promise<void> {
    let after: string | null = null;
    let wrote = false;
    for (;;) {
      const rows: (typeof attachment.$inferSelect)[] = await tx
        .select({ file: attachment })
        .from(attachment)
        .leftJoin(issue, eq(issue.id, attachment.issueId))
        .leftJoin(document, eq(document.id, attachment.documentId))
        .where(
          and(
            eq(attachment.workspaceId, workspaceId),
            or(
              and(isNotNull(issue.id), projectVisibleTo(userId, issue.projectId), isNull(issue.deletedAt)),
              and(isNotNull(document.id), this.documentVisible(userId), isNull(document.deletedAt)),
            ),
            after === null ? undefined : gt(attachment.id, after),
          ),
        )
        .orderBy(asc(attachment.id))
        .limit(batchSize)
        .then((found) => found.map((row) => row.file));
      for (const row of rows) {
        // Reading from a bucket and waiting for the client ask the database nothing: without this the transaction
        // would be ended for sitting idle (`IDLE_IN_TRANSACTION_TIMEOUT`).
        await tx.execute(sql`select 1`);
        const data = await this.bytes(tx, row);
        const item = {
          id: row.id,
          issueId: row.issueId,
          documentId: row.documentId,
          uploaderId: row.uploaderId,
          name: row.name,
          contentType: row.contentType,
          size: row.size,
          createdAt: iso(row.createdAt),
        };
        // The bytes are written a slice at a time, so a slow client has the drain time for each, not for a whole file.
        const open = `${wrote ? ',' : ''}\n    ${JSON.stringify(item).slice(0, -1)},"data":`;
        wrote = true;
        if (!data) {
          await write(`${open}null}`);
          continue;
        }
        await write(`${open}"`);
        for (let from = 0; from < data.length; from += FILE_SLICE_BYTES) {
          await tx.execute(sql`select 1`);
          await write(data.subarray(from, from + FILE_SLICE_BYTES).toString('base64'));
        }
        await write('"}');
      }
      if (rows.length < batchSize) break;
      after = rows[rows.length - 1]?.id ?? after;
    }
  }

  /** A file's bytes: from the database through the export's own snapshot, from the bucket as they are. */
  private async bytes(tx: Transaction, row: typeof attachment.$inferSelect): Promise<Buffer | null> {
    const id = row.blobId ?? row.id;
    if (row.storage === 'database') {
      const [blob] = await tx
        .select({ data: attachmentBlob.data })
        .from(attachmentBlob)
        .where(eq(attachmentBlob.id, id));
      return blob?.data ?? null;
    }
    return (await this.storage.find(row.storage)?.get(id)) ?? null;
  }

  /**
   * The relations (P15) in batches by id, each once for both of its issues. Both ends go through the same view as the
   * issues do (`projectVisibleTo`): for an owner that is every relation of the workspace, and a view that saw less
   * would never export a relation to an issue it does not export.
   */
  private async writeRelations(
    tx: Transaction,
    { userId, workspaceId }: Actor,
    write: ExportSink['write'],
    batchSize: number,
  ): Promise<void> {
    const first = alias(issue, 'relation_first');
    const second = alias(issue, 'relation_second');
    let after: string | null = null;
    let wrote = false;
    for (;;) {
      const rows: (typeof issueRelation.$inferSelect)[] = await tx
        .select({ relation: issueRelation })
        .from(issueRelation)
        .innerJoin(first, eq(first.id, issueRelation.issueId))
        .innerJoin(second, eq(second.id, issueRelation.relatedIssueId))
        .where(
          and(
            eq(issueRelation.workspaceId, workspaceId),
            projectVisibleTo(userId, first.projectId),
            projectVisibleTo(userId, second.projectId),
            isNull(first.deletedAt),
            isNull(second.deletedAt),
            after === null ? undefined : gt(issueRelation.id, after),
          ),
        )
        .orderBy(asc(issueRelation.id))
        .limit(batchSize)
        .then((found) => found.map((row) => row.relation));
      if (rows.length === 0) break;
      after = rows[rows.length - 1]?.id ?? after;
      const items = rows.map((row) => ({
        id: row.id,
        issueId: row.issueId,
        relatedIssueId: row.relatedIssueId,
        type: row.type,
        createdBy: row.createdBy,
        createdAt: iso(row.createdAt),
      }));
      await write(`${wrote ? ',' : ''}${items.map((item) => `\n    ${JSON.stringify(item)}`).join(',')}`);
      wrote = true;
      if (rows.length < batchSize) break;
    }
  }

  /** The issues of one batch, with their labels, previous IDs, comments and Activity read for the whole batch at once. */
  private async exportIssues(
    tx: Transaction,
    rows: readonly (typeof issue.$inferSelect)[],
    prefixes: ReadonlyMap<string, string>,
    cycleIds: ReadonlySet<string>,
  ): Promise<WorkspaceExport['issues']> {
    const ids = rows.map((row) => row.id);
    // One after the other: a transaction has one connection, which runs one query at a time.
    const labels = await tx
      .select({ issueId: issueLabel.issueId, labelId: issueLabel.labelId })
      .from(issueLabel)
      .where(isAnyUuid(issueLabel.issueId, ids))
      .orderBy(asc(issueLabel.createdAt), asc(issueLabel.id));
    const aliases = await tx
      .select({ issueId: issueAlias.issueId, projectId: issueAlias.projectId, number: issueAlias.number })
      .from(issueAlias)
      .where(isAnyUuid(issueAlias.issueId, ids))
      .orderBy(asc(issueAlias.createdAt), asc(issueAlias.id));
    const comments = await tx
      .select()
      .from(comment)
      .where(isAnyUuid(comment.issueId, ids))
      .orderBy(asc(comment.createdAt), asc(comment.id));
    const reactions = await tx
      .select()
      .from(reaction)
      .where(isAnyUuid(reaction.issueId, ids))
      .orderBy(asc(reaction.createdAt), asc(reaction.id));
    // Per target: a comment's id, or for a description the issue's.
    const reactionsOf = new Map<string, WorkspaceExport['issues'][number]['reactions']>();
    for (const item of reactions) {
      const target = item.commentId ?? item.issueId;
      const list = reactionsOf.get(target) ?? [];
      list.push({ userId: item.userId, emoji: item.emoji, createdAt: iso(item.createdAt) });
      reactionsOf.set(target, list);
    }
    const events = await tx
      .select()
      .from(activityEvent)
      .where(isAnyUuid(activityEvent.issueId, ids))
      .orderBy(asc(activityEvent.createdAt), asc(activityEvent.id));
    // The projects a `moved` entry names, and the other issue a relation entry names: both are `activity_event_ref`s.
    const moves = new Map<string, Partial<Record<ActivityEventRefSide, MoveEnd>>>();
    const refIds = events
      .filter((event) => event.kind === 'moved' || event.kind === 'relation_added' || event.kind === 'relation_removed')
      .map((event) => event.id);
    if (refIds.length > 0) {
      const refs = await tx.select().from(activityEventRef).where(isAnyUuid(activityEventRef.activityEventId, refIds));
      for (const ref of refs) {
        const sides = moves.get(ref.activityEventId) ?? {};
        sides[ref.side] = { projectId: ref.projectId, identifier: `${prefixes.get(ref.projectId)}-${ref.number}` };
        moves.set(ref.activityEventId, sides);
      }
    }

    const byIssue = <T extends { issueId: string }>(list: readonly T[]) => {
      const grouped = new Map<string, T[]>();
      for (const item of list) grouped.set(item.issueId, [...(grouped.get(item.issueId) ?? []), item]);
      return grouped;
    };
    const labelsOf = byIssue(labels);
    const aliasesOf = byIssue(aliases);
    const commentsOf = byIssue(comments);
    const eventsOf = byIssue(events);

    return rows.map((row) => {
      const identifier = `${prefixes.get(row.projectId)}-${row.number}`;
      return {
        id: row.id,
        identifier,
        projectId: row.projectId,
        number: row.number,
        previousIdentifiers: (aliasesOf.get(row.id) ?? [])
          .map((alias) => `${prefixes.get(alias.projectId)}-${alias.number}`)
          .filter((other) => other !== identifier),
        title: row.title,
        description: row.description,
        status: row.status,
        statusId: row.statusId,
        priority: row.priority,
        assigneeId: row.assigneeId,
        creatorId: row.creatorId,
        parentId: row.parentId,
        dueDate: row.dueDate,
        labelIds: (labelsOf.get(row.id) ?? []).map((item) => item.labelId),
        cycleId: row.cycleId && cycleIds.has(row.cycleId) ? row.cycleId : null,
        milestoneId: row.milestoneId,
        estimate: row.estimate,
        completedAt: row.completedAt ? iso(row.completedAt) : null,
        slaStartedAt: row.slaStartedAt ? iso(row.slaStartedAt) : null,
        slaBreachesAt: row.slaBreachesAt ? iso(row.slaBreachesAt) : null,
        slaCompletedAt: row.slaCompletedAt ? iso(row.slaCompletedAt) : null,
        archivedAt: row.archivedAt ? iso(row.archivedAt) : null,
        createdAt: iso(row.createdAt),
        updatedAt: iso(row.updatedAt),
        comments: (commentsOf.get(row.id) ?? []).map((item) => ({
          id: item.id,
          authorId: item.authorId,
          externalAuthor: item.externalAuthor,
          body: item.body,
          createdAt: iso(item.createdAt),
          editedAt: item.editedAt ? iso(item.editedAt) : null,
          parentId: item.parentId,
          resolvedAt: item.resolvedAt ? iso(item.resolvedAt) : null,
          resolvedById: item.resolvedBy,
          reactions: reactionsOf.get(item.id) ?? [],
        })),
        activity: (eventsOf.get(row.id) ?? []).map((event) => ({
          id: event.id,
          actorId: event.actorId,
          kind: event.kind,
          data: event.data,
          commentId: event.commentId,
          moved: event.kind === 'moved' ? (moves.get(event.id) ?? null) : null,
          relatedIssue:
            event.kind === 'relation_added' || event.kind === 'relation_removed'
              ? (moves.get(event.id)?.other ?? null)
              : null,
          createdAt: iso(event.createdAt),
        })),
        reactions: reactionsOf.get(row.id) ?? [],
      };
    });
  }
}
