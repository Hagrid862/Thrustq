/**
 * The CSV of a view or a project (#712, docs/guides/csv.md), made in the browser from the local copy. The copy holds
 * only what the person may see, and the rows are the ones the page lists, so the file can't say more than the screen.
 * Loaded when the person asks for the file, never in a page's first load.
 */
import { cycleLabel, estimateLabel, hasIssueNumber, type IssueRelationSide, type SyncRow } from '@thrustq/shared';
import { priorityNames } from '../../components/priority-icon';
import { statusNames } from '../../components/status-icon';
import { type DisplayGroupsInput, selectDisplayGroups } from '../display/groups';
import { issueKey } from '../issue/issue-key';
import { selectStatusName } from '../status/team-statuses';
import { personLabel, type Query, selectIssueLabels, selectIssueRelations } from '../store';
import { type CellComment, writeComments } from './comments';
import { toCsv } from './csv';

export const EXPORT_COLUMNS = [
  'ID',
  'Title',
  'Description',
  'Status',
  'Team status',
  'Priority',
  'Assignee',
  'Labels',
  'Project',
  'Parent',
  'Due date',
  'SLA due',
  'Estimate',
  'Cycle',
  'Milestone',
  'Created',
  'Updated',
  'Blocks',
  'Blocked by',
  'Related to',
  'Duplicate of',
  'Comments',
];

/** The issues the page lists, in its order, each once: under "group by label" one issue is in several groups. */
export function viewIssueIds(query: Query, input: DisplayGroupsInput): string[] {
  return [...new Set(selectDisplayGroups(query, input).flatMap((group) => group.issueIds))];
}

/** The comments of an issue, each thread's replies after it. A reply whose first comment is gone stands alone. */
function commentsOf(query: Query, issueId: string): CellComment[] {
  const all = query.ids('commentsByIssue', issueId).flatMap((id) => query.row('comment', id) ?? []);
  const there = new Set(all.map((comment) => comment.id));
  const cell = (comment: SyncRow<'comment'>, reply: boolean): CellComment => {
    const author = query.row('user', comment.author_id);
    return { author: author ? personLabel(author) : '', at: comment.created_at, body: comment.body, reply };
  };
  return all
    .filter((comment) => !comment.parent_id || !there.has(comment.parent_id))
    .flatMap((first) => [
      cell(first, false),
      ...all.filter((reply) => reply.parent_id === first.id).map((reply) => cell(reply, true)),
    ]);
}

/** The columns of the relations, as this issue reads each one. The other side of "duplicate of" lists it itself. */
const RELATION_SIDES: readonly IssueRelationSide[] = ['blocks', 'blocked_by', 'related', 'duplicate_of'];

export function issuesCsv(query: Query, issueIds: readonly string[], userId: string): string {
  const keyOf = (issue: SyncRow<'issue'> | undefined) => {
    const project = issue && query.row('project', issue.project_id);
    // An issue made offline has no number yet: no ID is better than a `WEB-?` that several issues share.
    return issue && project && hasIssueNumber(issue) ? issueKey(project.prefix, issue) : '';
  };
  const rows = issueIds.flatMap((id) => {
    const issue = query.row('issue', id);
    if (!issue) return [];
    const project = query.row('project', issue.project_id);
    const team = project && query.row('team', project.team_id);
    const assignee = issue.assignee_id ? query.row('user', issue.assignee_id) : undefined;
    const cycle = issue.cycle_id ? query.row('cycle', issue.cycle_id) : undefined;
    const milestone = issue.milestone_id ? query.row('milestone', issue.milestone_id) : undefined;
    return [
      [
        keyOf(issue),
        issue.title,
        issue.description,
        statusNames[issue.status],
        selectStatusName(query, issue),
        priorityNames[issue.priority],
        assignee ? personLabel(assignee) : '',
        selectIssueLabels(query, id)
          .map((label) => label.name)
          .join(', '),
        project?.name ?? '',
        keyOf(issue.parent_id ? query.row('issue', issue.parent_id) : undefined),
        issue.due_date ?? '',
        issue.sla_breaches_at ?? '',
        issue.estimate === null ? '' : estimateLabel(team?.estimate_scale ?? 'none', issue.estimate),
        cycle ? cycleLabel(cycle) : '',
        milestone?.name ?? '',
        issue.created_at,
        issue.updated_at,
        ...relationCells(query, id, userId, keyOf),
        writeComments(commentsOf(query, id)),
      ],
    ];
  });
  return toCsv([EXPORT_COLUMNS, ...rows]);
}

function relationCells(
  query: Query,
  issueId: string,
  userId: string,
  keyOf: (issue: SyncRow<'issue'>) => string,
): string[] {
  const relations = selectIssueRelations(query, issueId, userId);
  return RELATION_SIDES.map((side) =>
    relations
      .filter((relation) => relation.side === side)
      .map((relation) => keyOf(relation.issue))
      .filter(Boolean)
      .join(', '),
  );
}

/** `web-issues-2026-12-24.csv`: the name without what a file system refuses, and the day here. */
export function csvFilename(name: string, now = new Date()): string {
  const slug = name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0'));
  return `${slug || 'thrustq'}-issues-${day.join('-')}.csv`;
}

export function downloadCsv(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  // Not at once: the browser may still be reading it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
