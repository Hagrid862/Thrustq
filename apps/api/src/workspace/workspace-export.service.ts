import { Injectable } from '@nestjs/common';
import {
  type ActivityEventRefSide,
  WORKSPACE_EXPORT_FORMAT,
  WORKSPACE_EXPORT_VERSION,
  type WorkspaceExport,
} from '@thrustq/shared';
import { and, asc, eq, gt } from 'drizzle-orm';
import { Database, isAnyUuid, type Transaction } from '../database/database.js';
import {
  activityEvent,
  activityEventRef,
  comment,
  issue,
  issueAlias,
  issueLabel,
  label,
  project,
  team,
  workspace,
} from '../database/schema.js';
import { type Actor, PermissionService } from '../permission/permission.service.js';
import { projectVisibleTo, teamVisibleTo } from '../permission/visibility.js';

/** How many issues are loaded, with their comments and Activity, and written at a time. */
export const EXPORT_BATCH_SIZE = 200;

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
 * projects, labels and, for every issue, its comments and Activity.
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
  constructor(
    private readonly database: Database,
    private readonly permissions: PermissionService,
  ) {}

  /**
   * Writes the export of `workspaceId` to `sink`. Throws `NotFoundException` before anything is sent when the person
   * is not a member and `ForbiddenException` when they are not an owner (D3). An error after `start` leaves a partial
   * file: the caller must end the response abnormally so the download fails rather than looks complete.
   */
  async export(
    userId: string,
    workspaceId: string,
    sink: ExportSink,
    options: { batchSize?: number; now?: Date } = {},
  ): Promise<void> {
    const batchSize = options.batchSize ?? EXPORT_BATCH_SIZE;
    const actor: Actor = { userId, workspaceId };
    await this.database.snapshot(async (tx) => {
      await this.permissions.assertOwner(tx, actor);
      const [workspaceRow] = await tx.select().from(workspace).where(eq(workspace.id, workspaceId));
      if (!workspaceRow) throw new Error('The workspace of a current member does not exist');
      const exportedAt = options.now ?? new Date();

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
      const teamMembers = await this.permissions.teamMemberIds(
        tx,
        teams.map((row) => row.id),
      );
      const projectMembers = await this.permissions.projectMemberIds(
        tx,
        projects.map((row) => row.id),
      );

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
              memberIds: teamMembers.get(row.id) ?? [],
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
              createdAt: iso(row.createdAt),
            })),
          )}\n  ],`,
          `\n  "labels": [${lines(
            labels.map((row) => ({ id: row.id, name: row.name, color: row.color, createdAt: iso(row.createdAt) })),
          )}\n  ],`,
          '\n  "issues": [',
        ].join(''),
      );

      // Prefixes of every project, for the IDs an issue had in another project (aliases, moves). Another project's
      // prefix is visible to an owner, who sees them all.
      const prefixes = new Map(projects.map((row) => [row.id, row.prefix]));
      let first = true;
      for (const { id: projectId } of projects) {
        let after = 0;
        for (;;) {
          const rows = await tx
            .select()
            .from(issue)
            .where(and(eq(issue.projectId, projectId), gt(issue.number, after)))
            .orderBy(asc(issue.number))
            .limit(batchSize);
          if (rows.length === 0) break;
          after = rows[rows.length - 1]?.number ?? after;
          const items = await this.exportIssues(tx, rows, prefixes);
          await write(`${first ? '' : ','}${lines(items)}`);
          first = false;
          if (rows.length < batchSize) break;
        }
      }
      await write('\n  ]\n}\n');
    });
  }

  /** The issues of one batch, with their labels, previous IDs, comments and Activity read for the whole batch at once. */
  private async exportIssues(
    tx: Transaction,
    rows: readonly (typeof issue.$inferSelect)[],
    prefixes: ReadonlyMap<string, string>,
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
    const events = await tx
      .select()
      .from(activityEvent)
      .where(isAnyUuid(activityEvent.issueId, ids))
      .orderBy(asc(activityEvent.createdAt), asc(activityEvent.id));
    const moves = new Map<string, Partial<Record<ActivityEventRefSide, MoveEnd>>>();
    const moveIds = events.filter((event) => event.kind === 'moved').map((event) => event.id);
    if (moveIds.length > 0) {
      const refs = await tx.select().from(activityEventRef).where(isAnyUuid(activityEventRef.activityEventId, moveIds));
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
        priority: row.priority,
        assigneeId: row.assigneeId,
        creatorId: row.creatorId,
        parentId: row.parentId,
        dueDate: row.dueDate,
        labelIds: (labelsOf.get(row.id) ?? []).map((item) => item.labelId),
        createdAt: iso(row.createdAt),
        updatedAt: iso(row.updatedAt),
        comments: (commentsOf.get(row.id) ?? []).map((item) => ({
          id: item.id,
          authorId: item.authorId,
          body: item.body,
          createdAt: iso(item.createdAt),
          editedAt: item.editedAt ? iso(item.editedAt) : null,
        })),
        activity: (eventsOf.get(row.id) ?? []).map((event) => ({
          id: event.id,
          actorId: event.actorId,
          kind: event.kind,
          data: event.data,
          commentId: event.commentId,
          moved: moves.get(event.id) ?? null,
          createdAt: iso(event.createdAt),
        })),
      };
    });
  }
}
