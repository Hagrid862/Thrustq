import { ConflictException, Injectable } from '@nestjs/common';
import {
  ATTACHMENT_COPIES_MAX,
  type AttachmentList,
  attachmentIdsIn,
  attachmentPath,
  type DuplicateIssueBody,
  type Issue,
  isEstimateOnScale,
} from '@thrustq/shared';
import { and, asc, eq, isNull, type SQL } from 'drizzle-orm';
import { Database } from '../database/database.js';
import { attachment, issue, issueLabel } from '../database/schema.js';
import { fingerprint } from '../issue-api/idempotency.js';
import { IssueReader } from '../issue-api/issue-reader.service.js';
import { ResourceRows } from './resource-rows.service.js';
import { ResourceWrites, type Write } from './resource-writes.service.js';

/** The most files one answer lists, oldest first. */
const ATTACHMENTS_MAX = 500;
/** The most sub-issues a duplicate takes along. */
const DUPLICATE_SUB_ISSUES_MAX = 50;

/**
 * A copy gets files of its own, as the web app's duplicate does (#776): its description links to new ids, and the
 * server gives each the bytes of the original's. A file the caller may not read keeps the link to the source.
 */
function withOwnFiles(description: string, newId: (index: number) => string) {
  const sources = attachmentIdsIn(description).slice(0, ATTACHMENT_COPIES_MAX);
  if (sources.length === 0) return {};
  const files = sources.map((source, index) => ({ id: newId(index), source_id: source }));
  let linked = description;
  for (const { id, source_id } of files) {
    linked = linked.replace(new RegExp(attachmentPath(source_id), 'gi'), attachmentPath(id));
  }
  return { description: linked, attachment_copies: files };
}

@Injectable()
export class IssueActions {
  constructor(
    private readonly database: Database,
    private readonly reader: IssueReader,
    private readonly rows: ResourceRows,
    private readonly writes: ResourceWrites,
  ) {}

  /** The files of an issue or a document the caller was already found to see. */
  async attachments(of: { issueId: string } | { documentId: string }): Promise<AttachmentList> {
    const rows = await this.database.db
      .select()
      .from(attachment)
      .where('issueId' in of ? eq(attachment.issueId, of.issueId) : eq(attachment.documentId, of.documentId))
      .orderBy(asc(attachment.createdAt), asc(attachment.id))
      .limit(ATTACHMENTS_MAX);
    return {
      items: rows.map((row) => ({
        id: row.id,
        name: row.name,
        contentType: row.contentType,
        size: row.size,
        created_at: row.createdAt.toISOString(),
      })),
    };
  }

  /**
   * A copy of an issue: everything a person chose and nothing the server keeps about its past, as "Duplicate" in the
   * web app makes it. Each copy is one `issue.create`, the issue first, then its sub-issues that are not archived.
   */
  async duplicate(write: Write, issueId: string, body: DuplicateIssueBody): Promise<Issue> {
    const { user, workspaceId } = write;
    let made = '';
    await this.writes.run(write, fingerprint(['issue.duplicate', issueId], body), async (ids) => {
      const original = await this.rows.one(user, workspaceId, 'issue', issueId);
      const project = await this.rows.one(user, workspaceId, 'project', original.project_id);
      const team = await this.rows.one(user, workspaceId, 'team', project.team_id);
      const live = and(eq(issue.parentId, issueId), isNull(issue.archivedAt)) as SQL;
      const children = body.with_sub_issues
        ? await this.rows.all(user, workspaceId, 'issue', live, DUPLICATE_SUB_ISSUES_MAX + 1)
        : [];
      // Refused rather than copied in part: the caller would not know which sub-issues are missing.
      if (children.length > DUPLICATE_SUB_ISSUES_MAX) {
        throw new ConflictException(
          `An issue with more than ${DUPLICATE_SUB_ISSUES_MAX} sub-issues is duplicated alone`,
        );
      }
      const originals = [original, ...children];
      made = ids.row('resource');
      return Promise.all(
        originals.map(async (source, index) => {
          const labels = await this.rows.all(user, workspaceId, 'issue_label', eq(issueLabel.issueId, source.id));
          // An estimate the team's scale no longer has stays with the original: no new issue takes one.
          const sized = source.estimate !== null && isEstimateOnScale(team.estimate_scale, source.estimate);
          const args = {
            id: index === 0 ? made : ids.row(`resource:${index}`),
            project_id: source.project_id,
            title: source.title,
            description: source.description,
            // Left out as the web app does: the server then places the copy like any new issue (triage).
            ...(source.status !== 'backlog' && { status: source.status }),
            ...(source.status_id && { status_id: source.status_id }),
            priority: source.priority,
            assignee_id: source.assignee_id,
            label_ids: labels.map((link) => link.label_id),
            due_date: source.due_date,
            parent_id: index === 0 ? source.parent_id : made,
            // A team that has turned cycles off takes no issue into one.
            cycle_id: team.cycles_enabled ? source.cycle_id : null,
            estimate: sized ? source.estimate : null,
            milestone_id: source.milestone_id,
          };
          const own = withOwnFiles(source.description, (file) => ids.row(`file:${index}:${file}`));
          return { name: 'issue.create' as const, part: `issue.create:${index}`, args: { ...args, ...own } };
        }),
      );
    });
    // On a retry the steps are read again, and the ids come from the key: the same copy.
    return this.reader.issueNow(user.userId, made, workspaceId);
  }
}
